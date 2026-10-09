import re,sys
src=open(sys.argv[1]).read()
funcs=re.split(r'^//==== ',src,flags=re.M)[1:]
callers={}
for f in funcs:
    name=f.split(' ',1)[0]
    for c in set(re.findall(r'(FUN_[0-9a-f]{8})\(',f)):
        if c!=name: callers.setdefault(c,set()).add(name)
# Tick roots of the native main loop (0x43c920).
roots={'FUN_00401000':'5Hz','FUN_00402730':'15Hz'}
def up(fn,depth=0,seen=None):
    seen=seen or set()
    if fn in roots: return [roots[fn]]
    if depth>7 or fn in seen: return []
    seen.add(fn); out=[]
    for c in callers.get(fn,()):
        for r in up(c,depth+1,seen): out.append(fn+' <- '+r if depth==0 else c+'<-'+r if False else r)
    return out
for t in sys.argv[2:]:
    paths=set()
    def walk(fn,path,depth):
        if fn in roots: paths.add(' <- '.join(path+[fn])); return
        if depth>6 or fn in path: return
        for c in callers.get(fn,()): walk(c,path+[fn],depth+1)
    walk('FUN_00'+t,[],0)
    print(t, len(paths)); [print('   ',p) for p in sorted(paths,key=len)[:4]]
