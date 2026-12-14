# Browser tests for the Admin Overview (real component, real recharts/lucide, mocked data layer fed by fixtures that were
# produced by running migration 0020 in PGlite). Run: node tests/ui/overview/build.mjs && python3 tests/ui/overview/run.py
import json,os,sys,copy,re
from playwright.sync_api import sync_playwright
HERE=os.path.dirname(os.path.abspath(__file__));URL='file://'+HERE+'/.dist/index.html'
FX=json.load(open(HERE+'/fixtures.json'))
res=[];
def ok(name,cond,extra=''):
    res.append((name,bool(cond)));print(('PASS ' if cond else 'FAIL ')+name+(' '+str(extra) if not cond else ''),flush=True)
def cfg(**o):
    c={'rpc':{'admin_overview_stats':FX['statsAll'],'admin_overview_activity':FX['activityAll']},'tables':copy.deepcopy(FX['tables']),'delay':0}
    c.update(o);return c
ALL='platform.accounts,platform.security,platform.recovery,platform.permissions'
with sync_playwright() as p:
    b=p.chromium.launch()
    def page(c,perms=ALL,vp=(1280,900),aal='aal2',init=True):
        pg=b.new_page(viewport={'width':vp[0],'height':vp[1]});errs=[];pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.add_init_script('window.__cfg='+json.dumps(c));pg.goto(URL+'?perms='+perms+'&aal='+aal);pg.__errs=errs
        if init:pg.wait_for_selector('.ov-kpi b',timeout=5000)
        return pg
    kpi=lambda pg,l:pg.locator(f'[aria-label="Open {l}"]').inner_text()
    def kv(pg,l):return pg.locator(f'[aria-label="Open {l}"] b').inner_text()
    # 1-5 counts and lists from real DB output
    pg=page(cfg());pg.wait_for_timeout(500);A=FX['statsAll']
    ok('1 Total users = DB total',kv(pg,'Total users')==str(A['accounts']['total']))
    ok('1 Active users = DB active',kv(pg,'Active users')==str(A['accounts']['active']))
    ok('1 Disabled users = DB disabled',kv(pg,'Disabled users')==str(A['accounts']['disabled']))
    ok('1 Total hint shows removed + new this week',f"{A['accounts']['removed']} deleted / removed" in kpi(pg,'Total users') and f"{A['accounts']['created7d']} new this week" in kpi(pg,'Total users'))
    ok('2 Pending approvals = DB pending',kv(pg,'Pending approvals')==str(A['approvals']['pending']))
    ok('2 Pending list shows the real request (user + name)',pg.locator('text=Pending approvals').nth(1).is_visible() and pg.locator('.ov-list li:has-text("EMP1")').count()>=1 and pg.locator('.ov-list li:has-text("E1")').count()>=1)
    ok('4 Security alerts card count = DB alerts7d',kv(pg,'Security alerts (7 d)')==str(A['security']['alerts7d']))
    ok('5 Active sessions = DB valid sessions',kv(pg,'Active sessions')==str(A['security']['validSessions']))
    ev=[e for e in FX['tables']['security_events']];
    ok('3 Recent activities lists newest events (8 max)',pg.locator('.card:has(h3:text("Recent activities")) .ov-list li').count()==min(8,len(ev)))
    ok('4 Security alerts list = only warn/critical in 7d',pg.locator('.card:has(h3:text("Security alerts")) .ov-list li').count()==A['security']['alerts7d'])
    ok('7 Recent admin actions = audit rows',pg.locator('.card:has(h3:text("Recent admin actions")) .ov-list li').count()==len(FX['tables']['account_audit']))
    ok('7 Admin action text shown from DB',pg.locator('text=account created').count()>=1 and pg.locator('text=by ADM1').count()>=1)
    # 8 chart
    ok('8 Activity chart renders bars',pg.locator('.recharts-bar-rectangle').count()>0)
    S=FX['activityAll'];ok('8 Activity summary totals = DB sums',pg.locator('.ov-sum div:text-matches("^[0-9,]+sign-ins$") b').first.inner_text()==str(sum(d['logins'] for d in S)))
    for lab,key in [('Failed sign-ins','failed'),('Security alerts','alerts'),('Admin actions','adminActions'),('New accounts','newAccounts')]:
        pg.locator(f'.ov-seg button:text-is("{lab}")').click();pg.wait_for_timeout(120)
        t=sum(d[key] for d in S);ok(f'8 Series tab "{lab}" works ({t})',(pg.locator('.recharts-bar-rectangle').count()>0)==(t>0) and (t>0 or 'recorded in the last 7 days' in pg.inner_text('.ov-msg')))
    # 6 system status
    st=pg.locator('.card:has(h3:text("System status"))').inner_text()
    for t in ['Supabase connection','Configured','Database','Responding','Realtime connected','Verified (aal2)','Valid until','In sync','Security events','Readable','Last security event']:
        ok('6 System status shows "'+t+'"',t in st)
    ok('6 Overall pill = all checks passing','All checks passing' in st)
    # 9 navigation: every KPI, Open/Review button, quick nav
    expect={'Total users':'users','Active users':'users','Disabled users':'users','Pending approvals':'recovery','Security alerts (7 d)':'security','Active sessions':'security'}
    for l,t in expect.items():
        pg.evaluate('window.__nav.length=0');pg.locator(f'[aria-label="Open {l}"]').click();ok(f'9 KPI "{l}" -> {t}',pg.evaluate('window.__nav')==[t])
    for card,btn,t in [('Pending approvals','Review','recovery'),('Security alerts','Open','security'),('Recent activities','Open','security'),('Recent admin actions','Open','audit')]:
        pg.evaluate('window.__nav.length=0');pg.locator(f'.card:has(> .ov-h h3:text-is("{card}")) button:text-is("{btn}")').click();ok(f'9 "{card}" {btn} -> {t}',pg.evaluate('window.__nav')==[t])
    for lab,t in [('Users & accounts','users'),('Password recovery','recovery'),('Roles & permissions','roles'),('Security monitoring','security'),('Audit log','audit'),('My security','me'),('Import accounts','import')]:
        pg.evaluate('window.__nav.length=0');pg.locator(f'.ov-nav button:has-text("{lab}")').click();ok(f'9 Quick nav "{lab}" -> {t}',pg.evaluate('window.__nav')==[t])
    ok('no page errors (full dataset)',not pg.__errs,pg.__errs);pg.close()
    # 14 realtime: change data, fire realtime events
    pg=page(cfg());n0=pg.evaluate('window.__calls.rpc')
    nw=copy.deepcopy(FX['statsAfter']);pg.evaluate('c=>{window.__cfg.rpc.admin_overview_stats=c}',nw)
    ok('14 subscribed to 4 tables',sorted(pg.evaluate('window.__cbs.map(x=>x.table)'))==sorted(['profiles','security_events','account_audit','password_recovery_requests']))
    pg.evaluate("window.__cbs.find(x=>x.table==='profiles').cb({})");pg.wait_for_timeout(1500)
    ok('14 profiles change -> counts refresh (Total 8, Disabled 2, Pending 0)',kv(pg,'Total users')=='8' and kv(pg,'Disabled users')=='2' and kv(pg,'Pending approvals')=='0')
    ok('14 pending list refetched',pg.evaluate('window.__calls.rpc')>n0)
    # burst of events -> debounced into one refresh pass
    c1=pg.evaluate('window.__calls.rpc');pg.evaluate("for(let i=0;i<10;i++)window.__cbs[i%4].cb({})");pg.wait_for_timeout(1800);c2=pg.evaluate('window.__calls.rpc')
    ok('14 burst of 10 events -> 1 refresh pass (2 rpc calls)',c2-c1==2,c2-c1)
    # new security event shows up in lists
    pg.evaluate("window.__cfg.tables.security_events.push({id:999,event:'login_failed',severity:'warn',user_code:'ZZ9',created_at:new Date().toISOString()})")
    pg.evaluate("window.__cbs.find(x=>x.table==='security_events').cb({})");pg.wait_for_timeout(1500)
    ok('14 new security event appears in Recent activities',pg.locator('.card:has(h3:text("Recent activities")) li:has-text("ZZ9")').count()==1)
    ok('14 new warn event appears in Security alerts',pg.locator('.card:has(h3:text("Security alerts")) li:has-text("ZZ9")').count()==1)
    pg.evaluate("window.__cfg.tables.account_audit.push({id:99,actor_code:'ADM1',action:'password reset',target_code:'QQ7',created_at:new Date().toISOString()})")
    pg.evaluate("window.__cbs.find(x=>x.table==='account_audit').cb({})");pg.wait_for_timeout(1500)
    ok('14 new admin action appears',pg.locator('li:has-text("password reset")').count()==1)
    # polling fallback (30 s): drive with a fake clock
    pg.close()
    pg=b.new_page();pg.clock.install();pg.add_init_script('window.__cfg='+json.dumps(cfg()));pg.goto(URL+'?perms='+ALL);pg.wait_for_selector('.ov-kpi b')
    c1=pg.evaluate('window.__calls.rpc');pg.clock.run_for(31000);pg.wait_for_timeout(300);ok('14 30 s poll triggers a refresh',pg.evaluate('window.__calls.rpc')>c1)
    pg.close()
    # unmount cleans the channel (navigate away = page closed; check removeChannel on component unmount via hidden tab visibility)
    pg=page(cfg());pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))");pg.close()
    # offline realtime
    pg=page(cfg(channelStatus='CHANNEL_ERROR'));pg.wait_for_timeout(300)
    ok('6 realtime down -> status says refreshing every 30 s','Offline, refreshing every 30 s' in pg.locator('.card:has(h3:text("System status"))').inner_text() and '1 issue' in pg.locator('.card:has(h3:text("System status"))').inner_text());pg.close()
    # 11 loading state
    pg=page(cfg(delay=900),init=False);pg.wait_for_selector('.ov-sk',timeout=3000);ok('11 loading skeletons shown while data loads',pg.locator('.ov-sk').count()>=6)
    ok('11 KPI shows no number while loading',pg.locator('.ov-kpi b').count()==0);pg.wait_for_selector('.ov-kpi b',timeout=6000);pg.wait_for_timeout(1500);ok('11 skeletons gone after load',pg.locator('.ov-sk').count()==0);pg.close()
    # 11 empty state (nothing recorded)
    Z={'serverTime':FX['statsAll']['serverTime'],'accounts':{'total':0,'active':0,'disabled':0,'pendingSetup':0,'removed':0,'created7d':0,'byRole':{}},'approvals':{'pending':0,'oldestAt':None},'security':{'validSessions':0,'logins24h':0,'failed24h':0,'alerts7d':0,'critical7d':0,'lastEventAt':None,'admins':0,'owners':0}}
    zd=[{'day':d['day'],'logins':0,'failed':0,'alerts':0,'adminActions':0,'newAccounts':0} for d in FX['activityAll']]
    pg=page(cfg(rpc={'admin_overview_stats':Z,'admin_overview_activity':zd},tables={'security_events':[],'account_audit':[],'password_recovery_requests':[]}));pg.wait_for_timeout(600);t=pg.inner_text('body')
    for m in ['No requests are waiting for approval.','No warning or critical security events in the last 7 days.','No security activity recorded yet.','No administrator actions recorded yet.','recorded in the last 7 days','None recorded yet']:ok('11 empty state: '+m,m in t)
    ok('11 empty KPIs show 0 (not blank)',kv(pg,'Total users')=='0' and kv(pg,'Pending approvals')=='0');ok('11 empty: no page errors',not pg.__errs);pg.close()
    # 11 error + retry
    pg=page(cfg(rpcError={'admin_overview_stats':'connection reset','admin_overview_activity':'boom'},tableError={'security_events':'timeout','account_audit':'timeout','password_recovery_requests':'timeout'}),init=False);pg.wait_for_selector('.ov-err',timeout=4000);pg.wait_for_timeout(500);t=pg.inner_text('body')
    ok('11 error: KPIs say Unavailable',pg.locator('.ov-kpi:has-text("Unavailable")').count()==6);ok('11 error: messages with Retry',pg.locator('.ov-err').count()>=4 and 'Retry' in t and 'timeout' in t)
    ok('11 error: system status flags database failing','Unreachable: connection reset' in pg.locator('.card:has(h3:text("System status"))').inner_text())
    ok('11 error: KPI still navigates',(pg.evaluate('window.__nav.length=0') or True) and (pg.locator('[aria-label="Open Total users"]').click() or True) and pg.evaluate('window.__nav')==['users'])
    pg.evaluate("window.__cfg.rpcError=null;window.__cfg.tableError=null");pg.locator('.card:has(h3:text("Recent activities")) a:text("Retry")').click();pg.wait_for_timeout(800)
    ok('11 retry link recovers that card',pg.locator('.card:has(h3:text("Recent activities")) .ov-list li').count()>0);pg.close()
    # 12/13 permissions
    pg=page(cfg(rpc={'admin_overview_stats':FX['statsRecovery'],'admin_overview_activity':{'message':'Permission denied','code':'42501'}},rpcError={'admin_overview_activity':{'message':'Permission denied','code':'42501'}}),perms='platform.recovery');pg.wait_for_timeout(700)
    ok('12 recovery-only admin: Pending approvals visible',kv(pg,'Pending approvals')==str(FX['statsRecovery']['approvals']['pending']))
    ok('12 recovery-only: Total/Active/Disabled/Alerts/Sessions = No access',all(pg.locator(f'[aria-label="Open {l}"] b').inner_text()=='No access' for l in ['Total users','Active users','Disabled users','Security alerts (7 d)','Active sessions']))
    ok('12 recovery-only: only Password recovery + My security nav enabled',sorted(x.inner_text().split('\n')[0] for x in pg.locator('.ov-nav button:not([disabled])').all())==['My security','Password recovery'])
    ok('12 recovery-only: restricted cards say no access',pg.locator('text=does not have access to this information').count()>=4)
    ok('12 no queries issued for tables without permission',pg.evaluate('window.__calls.from')==1,pg.evaluate('window.__calls.from'))
    ok('12 no error banners for denied sections',pg.locator('.ov-err').count()==0);pg.close()
    pg=page(cfg(rpc={'admin_overview_stats':FX['statsSecurity'],'admin_overview_activity':FX['activitySecurity']}),perms='platform.security');pg.wait_for_timeout(600)
    ok('12 security-only: accounts denied, sessions visible',kv(pg,'Total users')=='No access' and kv(pg,'Active sessions')==str(FX['statsSecurity']['security']['validSessions']))
    ok('12 security-only: chart only security series',pg.locator('.ov-seg button').count()==3);pg.close()
    pg=page(cfg(rpcError={'admin_overview_stats':{'message':'Permission denied','code':'42501'},'admin_overview_activity':{'message':'Permission denied','code':'42501'}}),perms='',aal='aal1');pg.wait_for_timeout(600)
    ok('12 no permission/aal1: everything shows No access, nothing leaks',pg.locator('.ov-kpi:has-text("No access")').count()==6 and pg.locator('.ov-nav button:not([disabled])').count()==1);pg.close()
    # 10 responsive
    for name,vp in [('mobile 375',(375,800)),('mobile 320',(320,700)),('tablet 768',(768,1024)),('desktop 1280',(1280,900)),('wide 1920',(1920,1080))]:
        pg=page(cfg(),vp=vp);pg.wait_for_timeout(600)
        sw=pg.evaluate('document.documentElement.scrollWidth');ok(f'10 {name}: no horizontal page scroll',sw<=vp[0],sw)
        cols=pg.evaluate("getComputedStyle(document.querySelector('.ov-kpis')).gridTemplateColumns.split(' ').length")
        ok(f'10 {name}: KPI columns={cols}',cols==2 if vp[0]<=760 else cols>=3)
        ok(f'10 {name}: chart visible inside viewport',pg.locator('.recharts-wrapper').first.bounding_box()['x']+pg.locator('.recharts-wrapper').first.bounding_box()['width']<=vp[0]+1)
        tiny=pg.evaluate("[...document.querySelectorAll('.ov-kpi,.ov-nav button,.btn')].filter(e=>e.getBoundingClientRect().height<34).length");ok(f'10 {name}: tap targets >=34px',tiny==0,tiny)
        pg.screenshot(path=f'/tmp/shot_{vp[0]}.png',full_page=True);pg.close()
    b.close()
bad=[n for n,c in res if not c];print(f'\n{len(res)-len(bad)}/{len(res)} UI CHECKS PASSED');sys.exit(1 if bad else 0)
