// load environment variables from .env file
require('dotenv').config();
const {host,port}=require('./helpers/endpoints').endpoints(process.env);

module.exports = {
  HOST: host,
  PORT: port,
  MONGO_CONN_URL: process.env.MONGO_CONN_URL,
};
