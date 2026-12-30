'use strict';

// Read-only by default. Resolve duplicate names individually, with player-approved names.
require('dotenv').config({quiet:true});
const mongoose=require('mongoose');
mongoose.set('autoCreate',false);
mongoose.set('autoIndex',false);
const User=require('./models/user');

async function audit(){
  const conflicts=await User.aggregate([
    {$group:{_id:'$displayName',count:{$sum:1},players:{$push:{id:'$_id',name:'$displayName'}}}},
    {$match:{count:{$gt:1}}}
  ]).collation(User.nameCollation);
  console.log(JSON.stringify({conflicts},null,2));
  return conflicts.length;
}

async function main([action='--audit',id,replacement]){
  if(!process.env.MONGO_CONN_URL)throw Error('Set MONGO_CONN_URL for the intended database.');
  await mongoose.connect(process.env.MONGO_CONN_URL);
  if(action==='--rename'){
    const displayName=replacement?.trim().normalize('NFC');
    if(!mongoose.isObjectIdOrHexString(id) || !User.validName(displayName))
      throw Error('Use --rename <account-object-id> "<approved username>".');
    const current=await User.findById(id,'displayName').lean();
    if(!current || (await User.byName(current.displayName)).length<2)
      throw Error('Expected an account with a conflicting name.');
    if((await User.byName(displayName)).length)throw Error('That username is already taken.');
    // The claim index also protects concurrent registrations during cleanup.
    await User.collection.createIndex({displayName:1,nameClaimed:1},{
      name:'claimed_player_name',unique:true,collation:User.nameCollation,partialFilterExpression:{nameClaimed:true}
    });
    const result=await User.updateOne({_id:id,displayName:current.displayName},{$set:{displayName,nameClaimed:true}});
    if(!result.modifiedCount)throw Error('The account changed. Audit again.');
    console.log('Updated the selected account. Run --audit again.');
    return;
  }
  if(!['--audit','--finalize'].includes(action))throw Error('Choose --audit, --rename or --finalize.');
  if(await audit()){process.exitCode=2;return;}
  if(action==='--finalize'){
    await User.collection.createIndex({displayName:1},{
      name:'unique_player_name',unique:true,collation:User.nameCollation
    });
    console.log('All player names are protected by the unique index.');
  }
}
main(process.argv.slice(2)).catch(error=>{
  console.error(error.name==='Error'?error.message:'Name operation failed: '+error.name);
  process.exitCode=1;
}).finally(()=>mongoose.disconnect());
