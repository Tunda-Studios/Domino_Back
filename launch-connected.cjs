const { spawn } = require('node:child_process');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { setTimeout: wait } = require('node:timers/promises');
const PORT=3022; // Keep the older practice server available during the upgrade.

async function ready() {
  try {
    const res = await fetch('http://127.0.0.1:'+PORT+'/health',{signal:AbortSignal.timeout(1500)});
    return res.ok && (await res.json()).mongoStatus === 'connected';
  } catch { return false; }
}

async function launch() {
  const exe = path.resolve(__dirname,'../../PlayDominoSignIn/Domino.exe');
  if (!existsSync(exe)) throw new Error('Connected Windows build is missing.');
  if (!await ready()) {
    console.log('Waiting for Dominos Cut-Throat and MongoDB...');
    const server = spawn(process.execPath,['server.js'],{
      env:{...process.env,PORT:String(PORT),HOST:'127.0.0.1'},cwd:__dirname, windowsHide:true, detached:true, stdio:'ignore'
    });
    server.unref();
    for (let i=0; i<60 && !await ready(); i++) await wait(1000);
    if (!await ready()) throw new Error('Backend unavailable. Check npm start and the MongoDB connection.');
  }
  console.log('Database connected. Starting Dominos Cut-Throat.');
  const four=process.argv.includes('--four');
  for(let seat=1;seat<=(four?4:1);seat++){
    const profile=four?['-dominoProfile','local-seat-'+seat]:[];
    const player = spawn(exe,[...profile,'-dominoPort',String(PORT),'-screen-fullscreen','0','-screen-width',four?'900':'1280','-screen-height',four?'540':'720',
    '-logFile',path.join(path.dirname(exe),four?'seat-'+seat+'.log':'startup.log')],{
    cwd:path.dirname(exe), detached:true, stdio:'ignore'
  });
    player.unref();
    if(four) await wait(1300);
  }
}
launch().catch(e=>{ console.error(e.message); process.exitCode=1; });
