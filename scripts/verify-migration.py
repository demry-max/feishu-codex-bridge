from pathlib import Path
import subprocess,tempfile,os,json,sys,time,shutil
root=Path(__file__).resolve().parents[1]
candidate=root
evidence=root/'.tmp'/'verify-migration'
evidence.mkdir(parents=True, exist_ok=True)
results=[]
# OS boundary applies to all child processes.
sandbox=['/usr/bin/sandbox-exec','-p','(version 1)(allow default)(deny network*)']
node=shutil.which('node')
if not node: raise SystemExit('node unavailable')
with tempfile.TemporaryDirectory(prefix='codex-mechanism-check-') as temp:
 base={k:v for k,v in os.environ.items() if k in ('PATH','TMPDIR','LANG','LC_ALL')}
 base.update(HOME=temp,DATA_DIR=temp+'/data',WORKSPACE_DIR=temp+'/owner',GUEST_WORKSPACE_DIR=temp+'/guest',CODEX_HOME=temp+'/home',DOTENV_CONFIG_PATH=temp+'/absent.env',BRIDGE_APPROVAL_KEY_FILE=temp+'/approval-key',NODE_OPTIONS='--import='+str(candidate/'test/migration/network-guard.mjs'),MIGRATION_OS_NETWORK_DENY='1')
 def run(name,args,extra=None,timeout=25):
  env=base| (extra or {})
  started=time.monotonic()
  try:
   r=subprocess.run(sandbox+[node]+args,cwd=candidate,env=env,capture_output=True,text=True,timeout=timeout)
   output=r.stdout+r.stderr;code=r.returncode
  except subprocess.TimeoutExpired as e:
   output=(e.stdout or b'').decode()+(e.stderr or b'').decode();code=124
  (evidence/f'{name}.log').write_text(output)
  accepted = (code == 0 or (name == 'mock-startup' and code == 143 and 'MOCK_SMOKE_PASS' in output and 'MOCK_LIFECYCLE_PASS' in output)) and 'NETWORK_GUARD_PASS' in output and 'NETWORK_GUARD_FAIL' not in output
  results.append(dict(name=name,exit=code,passed=accepted,seconds=round(time.monotonic()-started,3),command=sandbox+[node]+args,network_barrier='OS network deny + Node preload'))
  print(name,'exit=',code)
  if not accepted: print(output[-5000:])
 run('network-isolation',['--test','--test-concurrency=1','test/migration/network-isolation.test.js'])
 if not results[-1]['passed']: raise SystemExit('network boundary probe failed; no integration gates started')
 loader=['--loader','./test/migration/mock-loader.mjs']
 run('native-tests',loader+['--test','--test-concurrency=1','test/migration/native.test.js'])
 run('target-regressions',loader+['--test','--test-concurrency=1','test/routing.test.js','test/codex.test.js','test/codex-context.test.js','test/guest-isolation.test.js'])
 run('rework-round2',['--test','--test-concurrency=1','test/migration/receipts.test.js','test/migration/rework.test.js'])
 portable=['std1-dedupe','std1-backfill','std1-ws-watchdog','std1-outbound','sched-approval','priv3-approval-card','turn-context','tool-audit','scheduler-reliability','priv3-scheduler-button']
 run('queue-unit-tests',['--test','--test-name-pattern=纯逻辑','test/portable/message-queue.test.js'])
 run('portable-tests',['--test','--test-concurrency=1']+[f'test/portable/{n}.test.js' for n in portable],timeout=45)
 run('mock-startup',loader+['src/index.js'],dict(FEISHU_APP_ID='cli_mock0000000000',FEISHU_APP_SECRET='mock-only-not-a-credential',OWNER_OPEN_ID='ou_mockowner',OWNER_MESSAGE_QUEUE='true',OWNER_TOOL_PROFILE='audit',SCHED_APPROVAL_MODE='button',DAILY_SESSION='shadow',HEARTBEAT_ENABLED='true',HEARTBEAT_INTERVAL_MIN='30',HEARTBEAT_QUIET_HOURS='22-08',HEARTBEAT_MAX_RUNS_PER_DAY='12',BMS_TOOL_ENABLED='0',BRAIN_TOOL_ENABLED='0',BRIDGE_BACKFILL='off',STARTUP_NOTICE='false',FEISHU_TOOLS='false',SHUTDOWN_GRACE_SEC='1'),timeout=8)
 syntax=[]
 for source in sorted((candidate/'src').rglob('*.js')):
  r=subprocess.run(sandbox+[node,'--check',str(source)],cwd=candidate,env=base,capture_output=True,text=True,timeout=5)
  syntax.append(dict(path=str(source.relative_to(candidate)),exit=r.returncode,output=r.stdout+r.stderr))
 (evidence/'syntax.json').write_text(json.dumps(syntax,indent=2))
 results.append(dict(name='syntax',exit=0 if all(x['exit']==0 for x in syntax) else 1,passed=all(x['exit']==0 for x in syntax),files=len(syntax),network_barrier='OS network deny; parser only'))
(evidence/'checks.json').write_text(json.dumps(results,indent=2))
sys.exit(1 if any(not x['passed'] for x in results) else 0)
