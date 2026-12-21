const { spawn } = require('node:child_process');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { setTimeout: wait } = require('node:timers/promises');
const { PORT } = require('./config');

async function ready() {
  try {
    const res = await fetch('http://127.0.0.1:'+PORT+'/test-db',{signal:AbortSignal.timeout(1500)});
    return (await res.json()).mongoStatus === 'connected';
  } catch { return false; }
}

async function launch() {
  const exe = path.resolve(__dirname,'../../PlayDominoConnected/Domino.exe');
  if (!existsSync(exe)) throw new Error('Connected Windows build is missing.');
  if (Number(PORT)!==3001) throw new Error('The Unity scene expects port 3001.');
  if (!await ready()) {
    console.log('Waiting for Domino and MongoDB...');
    const server = spawn(process.execPath,['server.js'],{
      cwd:__dirname, windowsHide:true, detached:true, stdio:'ignore'
    });
    server.unref();
    for (let i=0; i<60 && !await ready(); i++) await wait(1000);
    if (!await ready()) throw new Error('Backend unavailable. Check npm start and the MongoDB connection.');
  }
  console.log('Database connected. Starting Domino.');
  const player = spawn(exe,['-screen-fullscreen','0','-screen-width','1280','-screen-height','720',
    '-logFile',path.join(path.dirname(exe),'startup.log')],{
    cwd:path.dirname(exe), detached:true, stdio:'ignore'
  });
  player.unref();
}
launch().catch(e=>{ console.error(e.message); process.exitCode=1; });
