const nodemailer=require('nodemailer');
const {accountOrigin}=require('../helpers/endpoints');
const {readFileSync}=require('node:fs');

const SENDER_NAME='Dominos Cut-Throat (via Plog)';
const DEFAULT_SENDER='contact@plog.dev';
const FOOTER_NOTE='Sent via plog.dev — Plog is the parent company operating Dominos Cut-Throat (Tunda Studios).';

function settings(){
  const env=process.env;
  const shared=env.DOMINO_MAIL_ENV ? require('dotenv').parse(readFileSync(env.DOMINO_MAIL_ENV)) : {};
  const value=key=>env[key]||shared[key];
  const sender=value('EMAIL_USER')||DEFAULT_SENDER;
  return {sender,host:value('BREVO_SMTP_SERVER')||'smtp-relay.brevo.com',user:value('BREVO_SMTP_LOGIN'),
    pass:value('BREVO_SMTP_PASSWORD')};
}
function smtp({host,user,pass}){
  if(!host||!user||!pass)throw Error('Missing SMTP settings');
  return nodemailer.createTransport({host,port:587,requireTLS:true,auth:{user,pass},
    connectionTimeout:5000,greetingTimeout:5000,socketTimeout:8000});
}
let probe,healthyUntil=0;
async function checkAvailability(){
  if(Date.now()<healthyUntil)return;
  if(!probe)probe=smtp(settings()).verify()
    .then(()=>{healthyUntil=Date.now()+15000;})
    .finally(()=>{probe=null;});
  await probe;
}
function base(){
  return accountOrigin(process.env)+'/api/auth';
}
async function deliver(to,kind,token){
  const reset=kind==='reset-password';
  const title=reset?'Reset your Dominos Cut-Throat password':'Verify your Dominos Cut-Throat email';
  const link=base()+'/'+kind+'/'+token;
  const intro=reset
    ?'You requested to reset your password for your Dominos Cut-Throat account.'
    :'You requested to verify your email for your Dominos Cut-Throat account.';
  const introHtml=reset
    ?'You requested to reset your password for your <strong>Dominos Cut-Throat</strong> account.'
    :'You requested to verify your email for your <strong>Dominos Cut-Throat</strong> account.';
  const detail=reset?'Choose a new password within 15 minutes.':'Activate your account within one hour.';
  const text=title+'\n\n'+intro+'\n'+detail+'\n'+link+'\n\nIf you did not request this, ignore this email.\n\n'+FOOTER_NOTE;
  const html='<div style="font:16px sans-serif;background:#09292b;color:#fff;padding:36px">'+
    '<h2 style="color:#ffce6f;margin-top:0">Dominos Cut-Throat</h2>'+
    '<p>'+introHtml+'</p>'+
    '<p>'+detail+'</p>'+
    '<p style="margin:24px 0"><a style="display:inline-block;background:#ffce6f;color:#09292b;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:6px" href="'+link+'">'+title+'</a></p>'+
    '<p>If you did not request this, ignore this email.</p>'+
    '<hr style="border:none;border-top:1px solid #1b4d50;margin:24px 0">'+
    '<p style="font-size:13px;color:#b8d4d6;margin-bottom:0">'+FOOTER_NOTE+'</p></div>';
  const config=settings();
  try {
    await smtp(config).sendMail({from:{name:SENDER_NAME,address:config.sender},to,subject:title,text,html});
    healthyUntil=Date.now()+15000;
  } catch(err){
    healthyUntil=0;
    throw err;
  }
}
module.exports={deliver,checkAvailability};
