// Operator-only: npm run creator:add-default -- "Creator name" /absolute/path/to/portrait.jpg
import pg from "pg";import {readFile,stat} from "node:fs/promises";import {imageType} from "../src/creators.js";
const [name,path]=process.argv.slice(2);
if(!name?.trim()||name.length>80||!path||!process.env.DATABASE_URL)throw Error("Usage: npm run creator:add-default -- NAME IMAGE_PATH (DATABASE_URL required)");
if((await stat(path)).size>10485760)throw Error("Image must be 10 MiB or smaller");
const bytes=await readFile(path),mime=imageType(bytes);if(!mime)throw Error("Use JPEG, PNG or WebP");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
try{const {rows:[r]}=await pool.query("insert into creatorvex.ai_creators(name,is_default,status,image_bytes,image_mime,storage_path) values($1,true,'completed',$2,$3,'postgres:creatorvex.ai_creators') returning id",[name.trim(),bytes,mime]);console.log("Default creator added: "+r.id)}finally{await pool.end()}
