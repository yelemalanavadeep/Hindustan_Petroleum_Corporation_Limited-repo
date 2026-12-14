# Regenerates src/content/strings.json (UI wording the Content Manager lists). Run after changing UI text.
import re,glob,json,os
out={}
for f in sorted(glob.glob('src/*.tsx')):
    n=os.path.basename(f)[:-4]
    if n in('ControlCenter','AdminPortal','admin-main','main'):continue
    s=open(f).read()
    found=re.findall(r'>\s*([A-Z][^<>{}=;()\n]{1,120}?)\s*(?=<|\{)',s)+re.findall(r'(?:placeholder|title|aria-label)="([^"]{2,120})"',s)+re.findall(r"'([A-Z][A-Za-z]+(?: [^'\n]{1,100})?)'",s)
    u=sorted({x.strip() for x in found if len(x.strip())>1 and not x.isupper() and not re.search(r'[|&$\\]',x)})
    if u:out[n]=u
json.dump(out,open('src/content/strings.json','w'),indent=0)
print(sum(map(len,out.values())))
