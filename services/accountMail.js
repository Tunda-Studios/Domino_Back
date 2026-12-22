const nodemailer=require('nodemailer');
const {readFileSync}=require('node:fs');

function settings(){
  const env=process.env;
  const shared=env.DOMINO_MAIL_ENV ? require('dotenv').parse(readFileSync(env.DOMINO_MAIL_ENV)) : {};
  const value=key=>env[key]||shared[key];
  const sender=value('EMAIL_USER');
  if(!sender) throw Error('Missing sender');
  return {sender,host:value('BREVO_SMTP_SERVER'),user:value('BREVO_SMTP_LOGIN'),
    pass:value('BREVO_SMTP_PASSWORD'),key:env.BREVO_API_KEY};
}
function base(){
  const url=new URL(process.env.DOMINO_PUBLIC_URL||'http://127.0.0.1:'+(process.env.PORT||3000));
  const local=['127.0.0.1','localhost'].includes(url.hostname);
  if((url.protocol!=='https:' && !(local && url.protocol==='http:')) ||
    (local && process.env.NODE_ENV==='production')) throw Error('Set DOMINO_PUBLIC_URL');
  return url.origin+'/api/auth';
}
async function deliver(to,kind,token){
  const reset=kind==='reset-password';
  const title=reset?'Reset your Dominos Cut-Throat password':'Verify your Dominos Cut-Throat email';
  const link=base()+'/'+kind+'/'+token;
  const detail=reset?'Choose a new password within 15 minutes.':'Activate your account within one hour.';
  const text=title+'\n'+detail+'\n'+link+'\nIf you did not request this, ignore this email.';
  const html='<div style="font:16px sans-serif;background:#09292b;color:#fff;padding:36px">'+
    '<h2 style="color:#ffce6f">Dominos Cut-Throat</h2><p>'+detail+'</p><p><a style="color:#ffce6f" href="'+link+'">'+
    title+'</a></p><p>If you did not request this, ignore this email.</p></div>';
  const {sender,host,user,pass,key}=settings();
  if(key){
    const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'error',
      headers:{'api-key':key,'content-type':'application/json'},signal:AbortSignal.timeout(10000),
      body:JSON.stringify({sender:{name:'Dominos Cut-Throat',email:sender},to:[{email:to}],subject:title,
        htmlContent:html,textContent:text})});
    if(!response.ok) throw Error('Email rejected');
    return;
  }
  if(!host||!user||!pass)throw Error('Missing SMTP settings');
  const transport=nodemailer.createTransport({host,port:587,requireTLS:true,auth:{user,pass},
    connectionTimeout:6000,greetingTimeout:6000,socketTimeout:10000});
  await transport.sendMail({from:{name:'Dominos Cut-Throat',address:sender},to,subject:title,text,html});
}
module.exports={deliver};
