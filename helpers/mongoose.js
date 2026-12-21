const mongoose = require('mongoose')
const { MONGO_CONN_URL } = require(__basedir + '/config')

mongoose.connect(MONGO_CONN_URL, {
    
    ...(/^domino_test_[a-f0-9]{16}$/.test(process.env.DOMINO_TEST_DB||'') ? {dbName:process.env.DOMINO_TEST_DB} : {}),
}).then( async() => {
    
    console.log("[MONGODB] Connected!")

    
}).catch((error => {
    console.error("[MONGODB] Connection failed",error.name)
   
    // exitting helps when Mongo doesn't connect, to restart the server
    process.exit(10)
}))
