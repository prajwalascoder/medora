import { mkdir } from "node:fs/promises";
import { MongoMemoryReplSet } from "mongodb-memory-server";

await mkdir(".local/mongo",{recursive:true});
const replica = await MongoMemoryReplSet.create({
  instanceOpts:[{port:Number(process.env.MONGO_LOCAL_PORT || 27017),dbPath:".local/mongo",ip:"127.0.0.1",storageEngine:"wiredTiger"}],
  replSet:{count:1,name:"neet-local",storageEngine:"wiredTiger",ip:"127.0.0.1"},
});
console.log("Local MongoDB replica set ready at " + replica.getUri("neet"));
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,async()=>{
  await replica.stop({doCleanup:false,force:false});
  process.exit(0);
});
