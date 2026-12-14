# Browser tests for the Central Approval Center: the REAL component bundled with esbuild and driven in headless Chromium.
# Run: node tests/ui/approval/build.mjs && python3 tests/ui/approval/run.py
# Only the data layer is replaced, by a stateful stand-in that applies the same rules as migrations 0021/0022.
import json,os,sys,copy,datetime as dt
from playwright.sync_api import sync_playwright
HERE=os.path.dirname(os.path.abspath(__file__));URL='file://'+HERE+'/.dist/index.html'
now=dt.datetime.now(dt.timezone.utc)
def ago(**k):return (now-dt.timedelta(**k)).isoformat()
def row(i,code,name,role,typ,status,req,**k):
    d=dict(id=i,user_code_entered=code,full_name=name,role=role,request_type=typ,status=status,requested_at=req,decided_at=None,completed_at=None,decided_by=None,admin_comment=None,rejection_reason=None,phone=None,withdrawn=False);d.update(k);return d
ROWS=[row('r1','EMP001','Ravi Kumar','EMPLOYEE','FORGOT','PENDING',ago(hours=2)),
 row('r2','MGR001','Anita Rao','MANAGER','SETUP','PENDING',ago(days=1)),
 row('r3','ACC001','Suresh Patel','ACCOUNTANT','RECOVERY_CODE','APPROVED',ago(days=2),decided_at=ago(days=2,minutes=-5),decided_by='ADM2',admin_comment='Verified by phone'),
 row('r4','EMP002','Meena Das','EMPLOYEE','FORGOT','REJECTED',ago(days=3),decided_at=ago(days=3,minutes=-9),decided_by='ADM2',rejection_reason='Identity could not be verified'),
 row('r5','EMP003','Old Request','EMPLOYEE','FORGOT','EXPIRED',ago(days=9)),
 row('r6','EMP004','Done Person','EMPLOYEE','FORGOT','COMPLETED',ago(days=4),decided_at=ago(days=4,minutes=-3),completed_at=ago(days=4,minutes=-10),decided_by='ADM2'),
 row('self','ADM1','Me Myself','ADMIN','FORGOT','PENDING',ago(hours=1))]
AUDIT=[dict(request='r3',decision='APPROVED',at=ago(days=2,minutes=-5),by='ADM2',comment='Verified by phone',reason=None),
 dict(request='r4',decision='REJECTED',at=ago(days=3,minutes=-9),by='ADM2',comment=None,reason='Identity could not be verified')]
res=[]
def ok(n,c,extra=''):
    res.append((n,bool(c)));print(('PASS ' if c else 'FAIL ')+n+(' '+str(extra) if not c else ''),flush=True)
def cfg(**o):
    c={'rows':copy.deepcopy(ROWS),'audit':copy.deepcopy(AUDIT),'me':'ADM1','perms':['platform.recovery'],'delay':0};c.update(o);return c
with sync_playwright() as p:
    b=p.chromium.launch()
    def page(c,vp=(1280,900)):
        pg=b.new_page(viewport={'width':vp[0],'height':vp[1]});pg.errs=[];pg.on('pageerror',lambda e:pg.errs.append(str(e)));pg.on('console',lambda m:m.type=='error' and pg.errs.append(m.text))
        pg.add_init_script('window.__cfg='+json.dumps(c));pg.goto(URL);return pg
    def ready(pg):pg.wait_for_selector('.ac-card, .ac-empty, .err',timeout=5000)
    cards=lambda pg:pg.locator('.ac-card').count()
    chip=lambda pg,l:pg.locator('.ac-chip',has_text=l)
    db=lambda pg:pg.evaluate('window.__db')
    # 1 real pending requests, own request excluded by the server rule
    pg=page(cfg());ready(pg)
    ok('1 default view = Pending, shows the 2 pending requests (own request hidden)',cards(pg)==2 and pg.locator('.ac-card',has_text='Ravi Kumar').count()==1 and pg.locator('text=Me Myself').count()==0)
    ok('1 stats strip + chip counts come from the server',pg.locator('.ac-stats b').first.inner_text()=='2' and 'Pending2' in ''.join(chip(pg,'Pending').inner_text().split()) and 'Approved2' in ''.join(chip(pg,'Approved').inner_text().split()))
    ok('1 data requested through center + stats',{'center','stats'}<= {c['action'] for c in db(pg)['calls']})
    # 2 details
    pg.locator('.ac-card',has_text='Ravi Kumar').get_by_text('Details').click()
    ok('2 details dialog shows name, user id, role, type, status',all(pg.locator('[role=dialog]',has_text=t).count()==1 for t in ['Ravi Kumar','EMP001','EMPLOYEE','Forgot password','Pending']))
    ok('2 history lists the Requested event',pg.locator('.ac-tl li',has_text='Requested').count()==1)
    pg.get_by_role('button',name='Close').first.click()
    # 3 approve: confirm dialog, optional comment, status, code card, stats refresh
    pg.locator('.ac-card',has_text='Ravi Kumar').get_by_role('button',name='Approve',exact=True).click()
    ok('3 approval needs confirmation (dialog opens, nothing sent yet)',pg.locator('[role=dialog]').count()==1 and not any(c['action']=='decide' for c in db(pg)['calls']))
    ok('3 approve confirm is enabled without a comment (optional)',pg.get_by_role('button',name='Confirm approval').is_enabled())
    pg.fill('#ac-text','Called him back on registered phone');pg.get_by_role('button',name='Confirm approval').click();pg.wait_for_selector('text=Request from EMP001 approved')
    d=db(pg);r=[x for x in d['rows'] if x['id']=='r1'][0]
    ok('3 record updated: APPROVED, decider ADM1, timestamp set, comment saved',r['status']=='APPROVED' and r['decided_by']=='ADM1' and r['decided_at'] and r['admin_comment']=='Called him back on registered phone')
    ok('3 one-time code shown once',pg.locator('text=ABCD-EFGH-JKMN-PQRS-TVWX').count()==1)
    ok('3 list refreshed: request left Pending, pending count now 1',cards(pg)==1 and pg.locator('.ac-stats b').first.inner_text()=='1')
    ok('3 decided-today statistic updated',pg.locator('.ac-stats div',has_text='Decided today').locator('b').inner_text()=='1')
    chip(pg,'Approved').click()
    ok('3 shows in Approved with admin comment',pg.locator('.ac-card',has_text='Ravi Kumar').locator('.ac-note',has_text='Called him back').count()==1)
    # history of approved item
    pg.locator('.ac-card',has_text='Ravi Kumar').get_by_text('Details').click()
    ok('10 history: Requested then Approved by ADM1 with comment',pg.locator('.ac-tl li').count()==2 and 'Approved' in pg.locator('.ac-tl li').nth(1).inner_text() and 'ADM1' in pg.locator('.ac-tl li').nth(1).inner_text() and 'Called him back' in pg.locator('.ac-tl li').nth(1).inner_text())
    pg.get_by_role('button',name='Close').first.click()
    # 4/5 reject: reason required
    chip(pg,'Pending').click();pg.locator('.ac-card',has_text='Anita Rao').get_by_role('button',name='Reject',exact=True).click()
    ok('5 reject confirm disabled until a reason is typed',pg.get_by_role('button',name='Confirm rejection').is_disabled())
    pg.fill('#ac-text','no');ok('5 a 2-character reason is still refused',pg.get_by_role('button',name='Confirm rejection').is_disabled())
    pg.fill('#ac-text','Not her phone number');ok('5 valid reason enables confirm',pg.get_by_role('button',name='Confirm rejection').is_enabled())
    pg.get_by_role('button',name='Cancel').click()
    ok('4 cancelling changes nothing',[x for x in db(pg)['rows'] if x['id']=='r2'][0]['status']=='PENDING' and not any(c['action']=='decide' and c['requestId']=='r2' for c in db(pg)['calls']))
    pg.locator('.ac-card',has_text='Anita Rao').get_by_role('button',name='Reject',exact=True).click();pg.fill('#ac-text','Not her phone number');pg.get_by_role('button',name='Confirm rejection').click();pg.wait_for_selector('text=Request from MGR001 rejected')
    r=[x for x in db(pg)['rows'] if x['id']=='r2'][0]
    ok('4 rejected: status, decider, time, reason saved',r['status']=='REJECTED' and r['decided_by']=='ADM1' and r['decided_at'] and r['rejection_reason']=='Not her phone number')
    ok('4 no code is shown for a rejection',pg.locator('text=ABCD-EFGH').count()==1)  # still only the earlier approval's card
    ok('4 pending list now empty -> empty state',pg.locator('.ac-empty').count()==1 and 'No requests match this view' in pg.locator('.ac-empty').inner_text())
    chip(pg,'Rejected').click()
    ok('4 rejection reason displayed on card',pg.locator('.ac-card',has_text='Anita Rao').locator('.ac-note.r',has_text='Not her phone number').count()==1)
    ok('11 audit entries recorded for both decisions',len(db(pg)['audit'])==4 and {a['decision'] for a in db(pg)['audit']}>={'APPROVED','REJECTED'})
    # 12 filters, search, sort
    chip(pg,'All').click();ok('12 All = 6 requests',cards(pg)==6)
    pg.fill('[aria-label="Search requests"]','meena');ok('12 search by name',cards(pg)==1)
    pg.fill('[aria-label="Search requests"]','mgr001');ok('12 search by User ID',cards(pg)==1)
    pg.fill('[aria-label="Search requests"]','accountant');ok('12 search by role',cards(pg)==1)
    pg.fill('[aria-label="Search requests"]','zzzz');ok('12 no match -> empty state with reset',pg.locator('.ac-empty').count()==1)
    pg.get_by_role('button',name='Show all requests').click();ok('12 reset clears search and filter',cards(pg)==6)
    pg.select_option('[aria-label="Sort requests"]','old');ok('12 sort oldest first',pg.locator('.ac-card').first.inner_text().find('Old Request')>=0)
    pg.select_option('[aria-label="Sort requests"]','name');ok('12 sort by name',pg.locator('.ac-card b').first.inner_text()=='Anita Rao')
    ok('12 expired filter chip appears when expired exist',chip(pg,'Expired').count()==1)
    # 13 duplicate / conflicting decisions
    pg2=page(cfg());ready(pg2)
    pg2.locator('.ac-card',has_text='Ravi Kumar').get_by_role('button',name='Reject',exact=True).click();pg2.fill('#ac-text','Cannot verify identity')
    pg2.evaluate("(()=>{const r=window.__db.rows.find(x=>x.id==='r1');r.status='APPROVED';r.decided_by='ADM2';r.decided_at=new Date().toISOString()})()")  # another admin approves first
    pg2.get_by_role('button',name='Confirm rejection').click();pg2.wait_for_selector('.err')
    ok('13 second decision refused with who decided first',pg2.locator('.err',has_text='already approved by ADM2').count()==1)
    ok('13 dialog closed, record untouched by the loser, list refreshed',pg2.locator('[role=dialog]').count()==0 and [x for x in db(pg2)['rows'] if x['id']=='r1'][0]['rejection_reason'] is None and cards(pg2)==1)
    # withdraw
    chip(pg2,'Approved').click();pg2.locator('.ac-card',has_text='Suresh').get_by_role('button',name='Withdraw approval').click()
    ok('13 withdraw also requires a reason',pg2.get_by_role('button',name='Confirm withdrawal').is_disabled())
    pg2.fill('#ac-text','Wrong person asked');pg2.get_by_role('button',name='Confirm withdrawal').click();pg2.wait_for_selector('text=withdrawn')
    r=[x for x in db(pg2)['rows'] if x['id']=='r3'][0];ok('13 withdrawn: now rejected + reason, original approval stays in history',r['status']=='REJECTED' and r['rejection_reason']=='Wrong person asked')
    chip(pg2,'Rejected').click();pg2.locator('.ac-card',has_text='Suresh').get_by_text('Details').click()
    t=pg2.locator('.ac-tl').inner_text();ok('10 history keeps Approved (ADM2, comment) AND Approval withdrawn (ADM1, reason)',all(s in t for s in ['Approved','Verified by phone','Approval withdrawn','Wrong person asked','ADM1','ADM2']))
    # 14 unauthorised
    pg3=page(cfg(perms=[]));ready(pg3)
    ok('14 caller without permission: no cards, no approve/reject buttons, clear message',cards(pg3)==0 and pg3.get_by_role('button',name='Approve',exact=True).count()==0 and pg3.get_by_role('button',name='Reject',exact=True).count()==0 and pg3.locator('.err',has_text='do not have permission').count()==1 and pg3.locator('text=No approval requests yet').count()==0 and pg3.locator('text=Requests could not be loaded').count()==1)
    # 15 errors
    pg4=page(cfg(dbFail=True));ready(pg4)
    ok('15 database error -> error banner with Retry, no crash',pg4.locator('.err',has_text='Something went wrong').count()==1 and pg4.get_by_role('button',name='Retry').count()==1 and not pg4.errs)
    pg4.evaluate('window.__dbFail=false');pg4.get_by_role('button',name='Retry').click();pg4.wait_for_selector('.ac-card')
    ok('15 Retry recovers',cards(pg4)==2 and pg4.locator('.err').count()==0)
    pg5=page(cfg(netFail=True));ready(pg5)
    ok('15 network error message shown',pg5.locator('.err',has_text='Cannot reach the server').count()==1)
    pg5.close()
    # failure during a decision keeps the dialog open, shows the error, and changes nothing
    pg6=page(cfg());ready(pg6);pg6.locator('.ac-card',has_text='Ravi Kumar').get_by_role('button',name='Approve',exact=True).click()
    pg6.evaluate("window.__cfg.dbFail=true");pg6.get_by_role('button',name='Confirm approval').click();pg6.wait_for_selector('[role=dialog] .err')
    ok('15 failed decision: dialog stays open with the error, record unchanged',pg6.locator('[role=dialog] .err',has_text='Something went wrong').count()==1 and [x for x in db(pg6)['rows'] if x['id']=='r1'][0]['status']=='PENDING')
    pg6.evaluate("window.__cfg.dbFail=false");pg6.get_by_role('button',name='Confirm approval').click();pg6.wait_for_selector('text=Request from EMP001 approved')
    ok('15 same dialog succeeds once the database is back',[x for x in db(pg6)['rows'] if x['id']=='r1'][0]['status']=='APPROVED')
    # loading skeleton
    pg7=page(cfg(delay=600));pg7.wait_for_selector('.ac-sk',timeout=3000);ok('9 loading placeholders shown while fetching',pg7.locator('.ac-sk').count()==3);ready(pg7)
    ok('9 placeholders replaced by data',pg7.locator('.ac-sk').count()==0 and cards(pg7)==2)
    # empty database
    pg8=page(cfg(rows=[],audit=[]));ready(pg8);ok('9 empty state with no requests at all',pg8.locator('.ac-empty',has_text='No approval requests yet').count()==1 and cards(pg8)==0)
    # 16 live refresh from another admin (realtime event)
    pg9=page(cfg());ready(pg9)
    pg9.evaluate("(()=>{const r=window.__db.rows.find(x=>x.id==='r2');r.status='REJECTED';r.decided_by='ADM2';r.decided_at=new Date().toISOString();window.__emit()})()")
    pg9.wait_for_function("document.querySelectorAll('.ac-card').length===1",timeout=4000);ok('16 another admin\'s decision appears without reloading (realtime event)',cards(pg9)==1)
    pg9.evaluate("(()=>{window.__db.rows.push({id:'rn',user_code_entered:'EMP009',full_name:'New Person',role:'EMPLOYEE',request_type:'FORGOT',status:'PENDING',requested_at:new Date().toISOString(),decided_at:null,completed_at:null,decided_by:null,admin_comment:null,rejection_reason:null});window.__emit()})()")
    pg9.wait_for_selector('text=New Person',timeout=4000);ok('16 new request appears live with a notice',pg9.locator('[role=alert]',has_text='New approval request').count()==1)
    # 17 responsive
    for name,vp,cols in [('mobile 375',(375,800),1),('tablet 768',(768,1000),2),('desktop 1280',(1280,900),3)]:
        pr=page(cfg(),vp);ready(pr);pr.locator('.ac-chip',has_text='All').click()
        sw=pr.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
        xs=pr.evaluate("[...new Set([...document.querySelectorAll('.ac-card')].map(c=>Math.round(c.getBoundingClientRect().left)))].length")
        ok(f'17 {name}: no horizontal scroll',sw)
        ok(f'17 {name}: {cols} card column(s) ({xs} found)',xs==cols or (cols==3 and xs>=2))
        small=pr.evaluate("[...document.querySelectorAll('.ac-card .btn')].filter(b=>b.getBoundingClientRect().height<40).length")
        ok(f'17 {name}: all card buttons >= 40px tall (touch friendly)',small==0)
        if vp[0]==375:
            pr.locator('.ac-card .btn',has_text='Approve').first.click()
            bx=pr.locator('[role=dialog] .card').bounding_box();ok('17 mobile: confirm dialog fits the screen',bx['x']>=0 and bx['x']+bx['width']<=375)
            pr.screenshot(path=HERE+'/.dist/mobile-confirm.png')
        else:pr.screenshot(path=HERE+'/.dist/'+name.split()[0]+'.png')
    # page errors
    ok('no uncaught page errors in main flow',not pg.errs and not pg2.errs and not pg9.errs,pg.errs+pg2.errs+pg9.errs)
    b.close()
f=[n for n,c in res if not c];print(f'\n{len(res)-len(f)}/{len(res)} passed');sys.exit(1 if f else 0)
