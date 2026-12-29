const {isIP}=require('node:net');

function isLoopback(host){
  return host==='localhost' || host==='::1' || host==='[::1]' ||
    (isIP(host)===4 && host.startsWith('127.'));
}

function endpoints(env,launcher=false){
  const azure=Boolean(env.WEBSITE_SITE_NAME) && !launcher;
  const localHost=env.DOMINO_LOCAL_HOST || (isLoopback(env.HOST) && env.HOST) || '127.0.0.1';
  if(!isLoopback(localHost)) throw Error('DOMINO_LOCAL_HOST must be a loopback address');
  const loopback=localHost==='[::1]'?'::1':localHost;
  const host=launcher?loopback:env.HOST || (azure?'0.0.0.0':loopback);
  const defaultPort=!launcher && (azure || env.NODE_ENV==='production') ? 3000 : 3001;
  const port=Number((launcher && env.DOMINO_LOCAL_PORT) || env.PORT || defaultPort);
  if(!Number.isInteger(port) || port<1 || port>65535) throw Error('Invalid backend port');
  const origin='http://'+(loopback==='::1'?'[::1]':loopback)+':'+port;
  return {host,port,origin};
}

function accountOrigin(env){
  const url=new URL(env.DOMINO_PUBLIC_URL ||
    (env.WEBSITE_HOSTNAME?'https://'+env.WEBSITE_HOSTNAME:endpoints(env).origin));
  const local=isLoopback(url.hostname);
  if((url.protocol!=='https:' && !(local && url.protocol==='http:')) ||
    (local && (env.NODE_ENV==='production' || env.WEBSITE_SITE_NAME)) ||
    url.username || url.password) throw Error('Set DOMINO_PUBLIC_URL');
  return url.origin;
}

module.exports={endpoints,accountOrigin};
