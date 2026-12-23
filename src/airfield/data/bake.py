"""Offline bake: OpenStreetMap extracts (ODbL, (c) OpenStreetMap contributors) + terrarium DEM -> compact per-field JSON.
Not used at runtime. usage: python bake.py <dir with groom.json, f_<field>.json> <dem module dir> <out dir>   (needs shapely, numpy, pillow)
Local coordinates are metres east / north in the tangent frame at the field anchor."""
import sys,json,math
import numpy as np
from shapely.geometry import Polygon,LineString,Point,box,MultiPoint
from shapely.ops import unary_union,nearest_points
from shapely.geometry.polygon import orient
src,demdir,out=sys.argv[1:4];sys.path.insert(0,demdir)
from dem import h as dem
DEG=math.pi/180;A=6378137.0;E2=6.69437999014e-3
class Frame:
    def __init__(s,la,lo,h):
        s.la,s.lo,s.h=la,lo,h;s.o=s.ecef(la,lo,h);a,b=la*DEG,lo*DEG
        s.e=np.array([-math.sin(b),math.cos(b),0]);s.n=np.array([-math.sin(a)*math.cos(b),-math.sin(a)*math.sin(b),math.cos(a)])
    def ecef(s,la,lo,h):
        a,b=la*DEG,lo*DEG;N=A/math.sqrt(1-E2*math.sin(a)**2);return np.array([(N+h)*math.cos(a)*math.cos(b),(N+h)*math.cos(a)*math.sin(b),(N*(1-E2)+h)*math.sin(a)])
    def xy(s,la,lo):d=s.ecef(la,lo,s.h)-s.o;return float(d@s.e),float(d@s.n)
    def ll(s,x,y):
        la=s.la+y/110990;lo=s.lo+x/(111320*math.cos(s.la*DEG))
        for _ in range(4):
            u,v=s.xy(la,lo);la+=(y-v)/110990;lo+=(x-u)/(111320*math.cos(la*DEG))
        return la,lo
def EN(la,lo,la0,lo0):return (lo-lo0)*DEG*math.cos(la0*DEG)*A,(la-la0)*DEG*A
def polys(g):
    if g.is_empty:return []
    return [p for p in (g.geoms if hasattr(g,'geoms') else [g]) if p.geom_type=='Polygon' and p.area>.5]
def lines(g):
    if g.is_empty:return []
    r=[]
    for p in (g.geoms if hasattr(g,'geoms') else [g]):
        if p.geom_type=='LineString' and p.length>.5:r.append(p)
        elif p.geom_type=='LinearRing':r.append(LineString(p.coords))
    return r
R=lambda v,n=1:[round(float(c),n) for q in v for c in q[:2]]
def split(g,o,cell=140):
    """grid split so flat triangles follow the earth's curvature"""
    r=[]
    if g.is_empty:return r
    g=g.simplify(.08);x0,y0,x1,y1=g.bounds
    for i in range(int(x0//cell),int(x1//cell)+1):
        for j in range(int(y0//cell),int(y1//cell)+1):
            for p in polys(g.intersection(box(i*cell,j*cell,(i+1)*cell,(j+1)*cell))):
                r.append({'o':round(o(p) if callable(o) else o,1),'r':[R(p.exterior.coords[:-1],2)]+[R(k.coords[:-1],2) for k in p.interiors]})
    return r
def rect(p):
    q=list(p.minimum_rotated_rectangle.exterior.coords);a=math.dist(q[0],q[1]);b=math.dist(q[1],q[2]);c=p.minimum_rotated_rectangle.centroid
    ang=math.atan2(q[1][1]-q[0][1],q[1][0]-q[0][0])
    if a<b:a,b=b,a;ang+=math.pi/2
    return c.x,c.y,a,b,(ang+math.pi/2)%math.pi-math.pi/2     # long side w along ang

def bake(cfg):
    fr=Frame(cfg['lat'],cfg['lon'],cfg['h']);X=lambda la,lo:fr.xy(la,lo);la0,lo0=cfg['lat'],cfg['lon']
    d=json.load(open(f"{src}/{cfg['src']}"))['elements'];seen=set();E=[]
    for e in d:
        if (e['type'],e['id']) in seen:continue
        seen.add((e['type'],e['id']));g=e.get('geometry') or ([e] if 'lat' in e else [])
        E.append((e['id'],e.get('tags',{}),[X(q['lat'],q['lon']) for q in g if q]))
    rw=[]
    for r in cfg['runways']:
        a=r.get('xa') or X(*r['a']);b=r.get('xb') or X(*r['b']);a,b=a if isinstance(a,tuple) else tuple(a),b if isinstance(b,tuple) else tuple(b)
        if 'xa' in r:a=r['xa'];b=r['xb']
        if 'fit' in r:a,b=r['fit'](X)
        la,lo=fr.ll(*a);lb,lp=fr.ll(*b);rw.append({**{k:v for k,v in r.items() if k not in('a','b','fit')},'a':[round(c,2) for c in a],'b':[round(c,2) for c in b],'lla':[round(la,7),round(lo,7)],'llb':[round(lb,7),round(lp,7)]})
    paved=[r for r in rw if r.get('surface')!='salt']
    # height plane, least squares on the DEM under runways + taxiways
    pts=[]
    for r in paved:
        for t in np.linspace(0,1,30):pts+= [(r['lla'][0]+(r['llb'][0]-r['lla'][0])*t,r['lla'][1]+(r['llb'][1]-r['lla'][1])*t)]*3
    for i,t,g in E:
        if t.get('aeroway')in('taxiway','apron','hangar'):pts+=[fr.ll(*g[len(g)//2])]
    M=np.array([[1,*EN(*p,la0,lo0)] for p in pts]);y=np.array([dem(*p) for p in pts])
    w=np.ones(len(y))
    for _ in range(6):c,*_r=np.linalg.lstsq(M*w[:,None],y*w,rcond=None);w=1/(1+np.abs(M@c-y))
    plane={'h':round(c[0],2),'e':round(c[1],6),'n':round(c[2],6)};print(cfg['id'],plane,'resid p90',round(float(np.percentile(abs(M@c-y),90)),2))
    ph=lambda la,lo:c@[1,*EN(la,lo,la0,lo0)]
    # pavement
    run=unary_union([LineString([r['a'],r['b']]).buffer(r['width']/2,cap_style=2) for r in paved if not r.get('closed')]+[Polygon()])
    TW=cfg.get('taxiw',{});dw=cfg.get('tw',23);taxi=[];cl=[];apr=[];hangs=[]
    for i,t,g in E:
        if t.get('aeroway')=='apron' and len(g)>3:apr.append(Polygon(g).buffer(0))
    A0=unary_union(apr)
    for i,t,g in E:
        if t.get('aeroway')=='taxiway' and len(g)>1 and i not in cfg.get('skip',()):
            L=LineString(g)
            cl.append(L)
            if L.within(A0.buffer(6)) :continue
            if L.length<cfg.get('minTaxi',45) and i not in TW and not L.intersects(run.buffer(30)):
                taxi.append(L.buffer(9,cap_style=2,join_style=1));continue
            taxi.append(L.buffer(TW.get(i,dw)/2,cap_style=2 if L.length<150 else 1,join_style=1))
        if t.get('aeroway') in('stopway',) and len(g)>1:taxi.append(LineString(g).buffer(cfg.get('stopw',46)/2,cap_style=2))
    for p in cfg.get('extraApron',[]):apr.append(Polygon([X(*q) for q in p]))
    for p in cfg.get('extraTaxi',[]):taxi.append(LineString([X(*q) for q in p[0]]).buffer(p[1]/2,cap_style=2))
    bl=[]
    for i,t,g in E:
        if ('building' in t or t.get('aeroway')=='hangar') and len(g)>3 and t.get('aeroway')!='tower' and i not in cfg.get('skipB',()):
            p=Polygon(g).buffer(0)
            if p.area>6 and p.geom_type=='Polygon':bl.append([i,t,p])
    bl+= [[j,dict(building='yes'),Polygon([X(*q) for q in p])] for j,p in enumerate(cfg.get('extraB',[]))]
    bl.sort(key=lambda b:-b[2].area);keep=[]
    for b in bl:
        if any(b[2].intersection(k[2]).area>.55*b[2].area for k in keep):continue
        keep.append(b)
    if cfg.get('hangApron'):apr+=[p.minimum_rotated_rectangle.buffer(38,join_style=2) for i,t,p in keep]
    con=unary_union(apr).buffer(3).buffer(-3) if apr else Polygon()
    tot=unary_union([con,run]+taxi).buffer(13).buffer(-13).buffer(-1).buffer(1)
    con=con.difference(run);asp=tot.difference(con.buffer(.02)).difference(run.buffer(-.05))
    zone=cfg['flat'](X,tot) if 'flat' in cfg else tot.convex_hull.buffer(130).simplify(15)
    def hdg(p):
        q=min(cl,key=lambda l:l.distance(p.centroid)) if cl else None
        if q is None:return 0
        s=q.project(p.centroid);u,v=q.interpolate(max(0,s-4)),q.interpolate(min(q.length,s+4));return math.degrees(math.atan2(v.y-u.y,v.x-u.x))
    def cono(p):
        k=min(apr,key=lambda a:a.distance(p.centroid));return math.degrees(rect(k)[4])
    o={'id':cfg['id'],'name':cfg['name'],'lat':la0,'lon':lo0,'plane':plane,'runways':rw}
    o['con']=split(con,cono);o['asp']=split(asp,hdg)
    ring=[]
    for p in map(orient,polys(tot.simplify(.25))):ring+=[p.exterior]+list(p.interiors)
    o['edge']=[R(r.coords,1) for r in ring]                            # outline of everything paved: shoulders
    taxiEdge=[]
    for p in polys(tot.buffer(-1.1)):
        for r in [p.exterior]+list(p.interiors):taxiEdge+=lines(LineString(r.coords).difference(run.buffer(4)).difference(con.buffer(2)).simplify(.06))
    taxiEdge=[k for l in taxiEdge for k in lines(l.difference(unary_union([b[2] for b in keep]+[Polygon()])))]
    o['tedge']=[R(l.coords,2) for l in taxiEdge if l.length>12]
    C=[l.difference(run.buffer(-2) if not cfg.get('clOnRunway') else Polygon()).simplify(.05) for l in cl]
    o['cl']=[R(l.coords,2) for q in C for l in lines(q)]
    bz=[Point(0,0)]
    o['stop']=[R(g,2) for i,t,g in E if t.get('aeroway')=='stopway' and len(g)>1]
    # taxiway edge lights
    li=[]
    for p in polys(tot.buffer(2.2)):
        for r in [p.exterior]+list(p.interiors):
            r=LineString(r.coords);n=max(3,int(r.length/42))
            for k in range(n):
                q=r.interpolate(k/n*r.length)
                if run.distance(q)>6 and con.distance(q)>1.5 :li.append((q.x,q.y))
    o['tl']=R(li,1)
    hold=[]
    if not run.is_empty:
        ring1=run.buffer(58,join_style=2).boundary
        for l in cl:
            if l.length<40:continue
            x=l.intersection(ring1)
            for q in ([x] if x.geom_type=='Point' else [z for z in getattr(x,'geoms',[]) if z.geom_type=='Point']):
                if any(math.hypot(q.x-z[0],q.y-z[1])<45 for z in hold):continue
                s0=l.project(q);u,v=l.interpolate(max(0,s0-3)),l.interpolate(min(l.length,s0+3));a=math.atan2(v.y-u.y,v.x-u.x);rp=nearest_points(run,q)[0]
                if (rp.x-q.x)*math.cos(a)+(rp.y-q.y)*math.sin(a)<0:a+=math.pi
                c0=min(lines(LineString([(q.x-40*math.sin(a),q.y+40*math.cos(a)),(q.x+40*math.sin(a),q.y-40*math.cos(a))]).intersection(tot)),key=lambda z:z.distance(q),default=None)
                if c0 is not None and c0.length>8:m=c0.centroid;hold.append([round(m.x,2),round(m.y,2),round(math.degrees(a),2),round(c0.length,1)])
    o['hold']=hold
    # buildings
    OV=cfg.get('over',{});B=[];pv=tot
    for i,t,p in keep:
        x,y_,w,dp,ang=rect(p);fill=p.area/(w*dp) if w*dp else 0;nm=t.get('name','');ar=p.area;b=t.get('building','')
        hang='hangar' in (b,t.get('aeroway'))
        ty,hh='office',3.6
        if hang:ty='hangar';hh=max(7,min(17,4.5+.16*min(w,dp)))
        elif 'Quonset' in nm:ty='quonset';hh=4.2
        elif b=='bunker' or t.get('military')=='bunker':ty='igloo';hh=5
        elif w/dp>4.2 and 300<ar<900:ty='dorm';hh=3.0
        elif t.get('man_made')=='storage_tank':ty='tank';hh=9 if ar>150 else 6
        elif b=='fire_station':ty='fire';hh=7
        elif b in('warehouse','industrial') or ar>2600:ty='ware';hh=8 if ar>600 else 5
        elif ar>1100:ty='office';hh=7.6
        elif ar>220:ty='office';hh=4.2
        elif ar<60:ty='shed';hh=2.7
        else:ty='shed';hh=3.4
        ov=dict(OV.get(i,{}));ty=ov.pop('t',ty);hh=ov.pop('h',hh)
        # door side: 0:+n 1:-n of long side, 2:+w end 3:-w end
        ca,sa=math.cos(ang),math.sin(ang);best=(-1,0)
        for k,(nx,ny,l,of) in enumerate([(-sa,ca,w,dp/2),(sa,-ca,w,dp/2),(ca,sa,dp,w/2),(-ca,-sa,dp,w/2)]):
            q=Point(x+nx*(of+9),y_+ny*(of+9)).buffer(7);s=q.intersection(pv).area/q.area
            s+=.35*sum(1 for z in cl if z.length>5 and z.intersects(Point(x+nx*of,y_+ny*of).buffer(6)))
            if s>best[0]+.02:best=(s,k)
        if 'face' in ov:
            fx,fy=ov.pop('face');best=(1,int(np.argmax([-sa*fx+ca*fy,sa*fx-ca*fy,ca*fx+sa*fy,-ca*fx-sa*fy])))
        la,lo=fr.ll(x,y_);r={'t':ty,'x':round(x,2),'y':round(y_,2),'w':round(w,2),'d':round(dp,2),'a':round(ang,4),'h':round(hh,1),'k':best[1],'s':round(min(1,best[0]),2)}
        if ty in('office','ware','fire') and fill<.86 and len(p.exterior.coords)<40:r['p']=R(p.simplify(.4).exterior.coords[:-1],1)
        if not zone.contains(Point(x,y_)):
            r['z']=round(dem(la,lo),1)
            if math.hypot(x,y_)>cfg.get('bmax',5200):continue
        r.update(ov)
        if nm and hang or i in OV:r['n']=nm
        B.append(r)
    o['bld']=B
    pads=unary_union([p.buffer(13) for i,t,p in keep if zone.contains(p.centroid)]).buffer(9).buffer(-9).simplify(.8).intersection(zone)
    o['pad']=split(pads,0);o['padEdge']=[R(r.coords,1) for p in map(orient,polys(pads)) for r in [p.exterior]+list(p.interiors) if r.length>40]
    lots=[]
    rd=[];fe=[];po=[];tk=[];nav=[];ps=[]
    Z=zone.buffer(-5)
    for i,t,g in E:
        if t.get('amenity')=='parking' and len(g)>3:
            p=Polygon(g).buffer(0).difference(tot)
            for q in polys(p.intersection(Z)):lots.append(q)
        h=t.get('highway')
        if h and h not in('footway','path') and len(g)>1:
            s=t.get('surface','');dirt=h=='track' or s in('dirt','sand','ground','unpaved','salt','gravel','dirt/sand')
            for l in lines(LineString(g).intersection(Z).difference(tot.buffer(-1) if dirt else tot)):rd.append([1 if dirt else 0,3.8 if dirt else 8.5 if h=='tertiary' else 5.5 if t.get('service') else 7]+R(l.simplify(.15).coords,1))
        if t.get('barrier')=='fence' and len(g)>1 and math.hypot(*g[0])<4500:fe.append([round(dem(*fr.ll(*g[0])),1) if not zone.contains(Point(g[0])) else 0]+R(g,1))
        if t.get('power') in('pole','tower') and len(g)==1:
            z=zone.contains(Point(g[0]))
            if math.hypot(*g[0])<5000:po.append([round(g[0][0],1),round(g[0][1],1),0 if z else round(dem(*fr.ll(*g[0])),1),int(t['power']=='tower')])
        if t.get('aeroway')=='parking_position':
            q=g[-1];a=math.atan2(g[-1][1]-g[-2][1],g[-1][0]-g[-2][0]) if len(g)>1 else 0;ps.append([round(q[0],1),round(q[1],1),round(math.degrees(a),1)])
        if t.get('man_made') in('storage_tank','water_tower','tower','antenna','radar','beacon') and len(g)==1 and math.hypot(*g[0])<5200:
            z=zone.contains(Point(g[0]));tk.append([t['man_made'],round(g[0][0],1),round(g[0][1],1),0 if z else round(dem(*fr.ll(*g[0])),1)])
        if t.get('aeroway')=='tower' or 'aircraft_control' in t.get('tower:type',''):
            q=Polygon(g).centroid if len(g)>3 else Point(g[0]);o['tower']=[round(q.x,1),round(q.y,1)]
    wires=[]
    for i,t,g in E:
        if t.get('power') in('line','minor_line') and len(g)>1:
            for a,b in zip(g,g[1:]):
                if math.hypot(*a)<4000 and math.hypot(*b)<4000 and math.dist(a,b)<400:wires.append([round(v,1) for v in (*a,*b)])
    o.update(lot=[{'o':round(math.degrees(rect(p)[4]),1),'r':[R(p.exterior.coords[:-1],1)]} for p in lots],road=rd,fence=fe,pole=po,misc=tk,park=ps,wire=wires)
    fl=[{'poly':[[round(v,6) for v in fr.ll(*q)] for q in zone.exterior.coords[:-1]],'blend':cfg.get('blend',150)}]
    if 'lake' in cfg:
        L=cfg['lake'];sal=[r for r in rw if r.get('surface')=='salt'];hu=MultiPoint([q for r in sal for q in(r['a'],r['b'])]).convex_hull.buffer(120).difference(zone.buffer(L.get('gap',160)))
        hu=max(polys(hu),key=lambda p:p.area).simplify(20);fl.append({'poly':[[round(v,6) for v in fr.ll(*q)] for q in hu.exterior.coords[:-1]],'blend':L.get('blend',150),'h':L['h']})
    o['flat']=fl;o['zone']=R(zone.exterior.coords[:-1],1)
    s=json.dumps(o,separators=(',',':'));open(f"{out}/{cfg['id']}.json",'w').write(s)
    print('  ',len(s)//1024,'kB',{k:len(v) for k,v in o.items() if isinstance(v,list)})

def oldrwy(X):      # closed western runway: not in OSM, measured on Sentinel-2 (10 m), heading 157.1 true
    k=math.cos(37.235*DEG)*111320;n=X(37.25032,-115.80837);dx,dy=(-115.79187+115.80837)*k,(37.21728-37.25032)*110990;l=math.hypot(dx,dy);u,v=dx/l,dy/l
    f=lambda s:(n[0]+u*s-v*(-30+(s-400)*.02),n[1]+v*s+u*(-30+(s-400)*.02));return f(110),f(3560)
G=dict(id='groom',name='Groom Lake (KXTA)',src='groom.json',lat=37.235,lon=-115.805,h=1360.9,tw=23,
  taxiw={22697658:30,46867865:37,46867863:23,334439362:23},bmax=5200,
  runways=[dict(ids=['14L','32R'],a=(37.24824,-115.80026),b=(37.21789,-115.78426),width=61,surface='asphalt',lights=1,ends='concrete'),
    dict(ids=['14R','32L'],fit=oldrwy,a=(37.24,-115.8),b=(37.22,-115.79),width=46,surface='asphalt',closed=1),
    dict(ids=['09L','27R'],a=(37.26785,-115.81685),b=(37.26222,-115.77826),width=30,surface='salt'),
    dict(ids=['09R','27L'],a=(37.26739,-115.81696),b=(37.26175,-115.77837),width=30,surface='salt'),
    dict(ids=['03L','21R'],a=(37.25446,-115.80894),b=(37.27533,-115.78662),width=30,surface='salt'),
    dict(ids=['03R','21L'],a=(37.25428,-115.80867),b=(37.27515,-115.78635),width=30,surface='salt')],
  lake=dict(h=1344.6,blend=170,gap=190),blend=170,stopw=61,
  flat=lambda X,t:Polygon([X(*q) for q in [(37.2517,-115.8125),(37.2520,-115.7985),(37.2440,-115.7945),(37.2300,-115.7870),(37.2160,-115.7795),(37.2140,-115.7795),(37.2098,-115.7815),(37.2098,-115.7900),(37.2120,-115.8060),(37.2118,-115.8112),(37.2165,-115.8118),(37.2230,-115.8125),(37.2270,-115.8150),(37.2298,-115.8172),(37.2345,-115.8187),(37.2395,-115.8198),(37.2440,-115.8225),(37.2470,-115.8225),(37.2492,-115.8195)]]),
  skipB=(580161087,725713479,233877243),
  extraB=[[(37.23800,-115.81397),(37.23803,-115.81325),(37.23735,-115.81321),(37.23732,-115.81393)]],
  extraApron=[[(37.24595,-115.81755),(37.24595,-115.81700),(37.24425,-115.81690),(37.24425,-115.81748)],[(37.24745,-115.81295),(37.24748,-115.81175),(37.24600,-115.81165),(37.24600,-115.81290)],
    [(37.2362,-115.8139),(37.2362,-115.8126),(37.2348,-115.8125),(37.2348,-115.8139)],[(37.23475,-115.8053),(37.23475,-115.80445),(37.2333,-115.8043),(37.2333,-115.8052)],[(37.22835,-115.79965),(37.2284,-115.79865),(37.2272,-115.79862),(37.2272,-115.79965)]],
  over={126257489:dict(t='hangar',h=30,style='big'),45245988:dict(h=20),546755682:dict(t='hangar',h=21,style='big'),200300360:dict(t='hangar',h=9,style='shelter'),
    45246172:dict(h=11.5,bays=4,face=(0,1)),238009013:dict(h=11.5,bays=4,open=1,face=(0,1)),1084671247:dict(h=17,face=(-1,0),bays=4),1084671248:dict(h=17,face=(1,0),bays=4),45244890:dict(h=14,bays=2),45244856:dict(h=14,bays=2),45244910:dict(h=14,bays=2),45244919:dict(h=14,bays=2),
    45245327:dict(t='office',h=11),45245564:dict(t='office',h=10.5),45245098:dict(t='ware',h=7),45246146:dict(t='plant',h=11),45246640:dict(t='shed',h=4),45245572:dict(t='office',h=5),93638658:dict(h=9),45246007:dict(t='office',h=9),45246167:dict(h=13),
    200300356:dict(t='dish',h=9),200300361:dict(t='dish',h=6),580150702:dict(t='dish',h=6),233771908:dict(t='rcs',h=25),45246646:dict(t='office',h=6)})
bake(G)
def F(id,name,lat,lon,rw,**k):
    h=float(dem(lat,lon));bake(dict(id=id,name=name,src=f'f_{id}.json',lat=lat,lon=lon,h=h,runways=rw,bmax=9000,**k))
r=lambda i,j,a,b,w,s='concrete',**k:dict(ids=[i,j],a=a,b=b,width=w,surface=s,lights=0 if s=='salt' else 1,**k)
F('beale','Beale AFB (KBAB)',39.136,-121.4366,[r('15','33',(39.1517193,-121.4433509),(39.1205054,-121.4297887),91)],hangApron=1)
F('palmdale','Palmdale USAF Plant 42 (KPMD)',34.6294,-118.0846,[r('04','22',(34.6169311,-118.0915926),(34.6372795,-118.0603068),46),r('07','25',(34.6306042,-118.1130804),(34.6327673,-118.0734119),61)],tw=30,hangApron=1)
F('edwards','Edwards AFB (KEDW)',34.9100,-117.8840,[r('05R','23L',(34.8945504,-117.9050252),(34.9162718,-117.8624458),91),r('05L','23R',(34.9027332,-117.9048076),(34.9200967,-117.8707858),61,'asphalt'),r('07','25',(34.8946626,-117.882069),(34.899491,-117.8560431),15),
   r('18L','36R',(34.9942008,-117.8457419),(34.9342687,-117.8710981),91,'salt'),r('15','33',(34.9765445,-117.8711326),(34.8986436,-117.8502133),91,'salt')],tw=27,lake=dict(h=float(dem(34.95,-117.855)),gap=200,blend=200))
F('kadena','Kadena AB (RODN)',26.3556,127.7677,[r('05L','23R',(26.3447224,127.74941),(26.3670346,127.7800576),91),r('05R','23L',(26.342604,127.7530611),(26.3666683,127.786109),61)],tw=23)
F('mildenhall','RAF Mildenhall (EGUN)',52.3619,0.4864,[r('10','28',(52.3648274,0.4663771),(52.3590279,0.5064428),60,'asphalt')],tw=20,extraTaxi=[([(52.3654665,0.4619417),(52.3648274,0.4663771)],60),([(52.3590279,0.5064428),(52.3584077,0.5108632)],60)])
F('eielson','Eielson AFB (PAEI)',64.6657,-147.1015,[r('14','32',(64.6840616,-147.1178183),(64.6472796,-147.0851598),46)],tw=23,hangApron=1)
