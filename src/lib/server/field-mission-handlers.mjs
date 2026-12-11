import {assertQueueEnvironment,QueueError} from './whatsapp-queue-policy.mjs';
export function createFieldMissionHandlers({reader,authenticate,encodeCursor,decodeCursor,env=process.env}){
 const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 const run=fn=>async(request,context)=>{
 try{
 assertQueueEnvironment(env);
 if(typeof authenticate!=='function'||!reader)throw new QueueError(503,'MISSION_API_DISABLED');
 const actor=await authenticate(request);
 if(!actor)throw new QueueError(401,'UNAUTHENTICATED');
 return json(await fn(request,context,actor));
 }catch(error){
 const status=error instanceof QueueError&&[400,401,403,404,409,503].includes(error.status)?error.status:500;
 return json({error:status===500?'INTERNAL_ERROR':status===403||status===404?'MISSION_NOT_ACCESSIBLE':error.message},status===403?404:status);
 }
 };
 return {
 list:run(async(request,context,actor)=>{
 const params=new URL(request.url).searchParams;
 if([...params.keys()].some(k=>!['status','limit','cursor'].includes(k)||params.getAll(k).length!==1))throw new QueueError(400,'INVALID_MISSION_QUERY');
 if(typeof encodeCursor!=='function'||typeof decodeCursor!=='function')throw new QueueError(503,'MISSION_API_DISABLED');
 const status=params.get('status'),raw=params.get('limit'),cursor=params.get('cursor');
 if(raw!==null&&!/^[1-9][0-9]?$/.test(raw)||cursor!==null&&(!cursor||cursor.length>2048))throw new QueueError(400,'INVALID_MISSION_QUERY');
 const limit=raw===null?20:Number(raw);
 const after=cursor===null?null:await decodeCursor({cursor,actor,status});
 if(cursor!==null&&!after)throw new QueueError(400,'INVALID_CURSOR');
 const result=await reader.list({actor,status,after,limit});
 return {items:result.items,nextCursor:result.nextScanCursor?await encodeCursor({after:result.nextScanCursor,actor,status}):null};
 }),
 detail:run(async(request,context,actor)=>{
 const {id}=await context.params;
 return reader.read({missionId:id,actor});
 })
 };
}
