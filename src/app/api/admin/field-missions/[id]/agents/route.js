import {assertQueueEnvironment,QueueError,validKey} from '@/lib/server/whatsapp-queue-policy.mjs';
import {createFieldMissionAccess} from '@/lib/server/field-mission-access.mjs';
import {createFieldMissionReader} from '@/lib/server/field-mission-read.mjs';
import {createFieldMissionCursor} from '@/lib/server/field-mission-cursor.mjs';
import {createFieldAgentSearch} from '@/lib/server/field-agent-search.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request,context){
 try{
 assertQueueEnvironment();
 const secret=process.env.FIELD_MISSION_CURSOR_SECRET;
 if(!/^[a-f0-9]{64}$/i.test(secret||''))throw new QueueError(503,'MISSION_API_DISABLED');
 const {adminDb,requireStaff}=await import('@/lib/server/admin.js');
 const db=adminDb();
 if(db.projectId!=='demo-motuka-c2')throw new QueueError(503,'MISSION_API_DISABLED');
 const access=createFieldMissionAccess({db,requireStaff});
 const actor=await access.authenticate(request);
 const {id}=await context.params;
 if(!validKey(id))throw new QueueError(400,'INVALID_MISSION_ID');
 const params=new URL(request.url).searchParams;
 if([...params.keys()].some(k=>!['limit','cursor'].includes(k)||params.getAll(k).length!==1))throw new QueueError(400,'INVALID_AGENT_QUERY');
 const raw=params.get('limit'),token=params.get('cursor');
 if(raw!==null&&!/^[1-9][0-9]?$/.test(raw))throw new QueueError(400,'INVALID_AGENT_QUERY');
 const reader=createFieldMissionReader({db,authorizeScope:access.authorizeScope});
 const search=createFieldAgentSearch({db,reader});
 const cursor=createFieldMissionCursor({secret});
 const status='agent-search:'+id;
 const after=token===null?null:await cursor.decodeCursor({cursor:token,actor,status});
 if(token!==null&&!after)throw new QueueError(400,'INVALID_CURSOR');
 const result=await search({actor,missionId:id,after,limit:raw===null?20:Number(raw)});
 const {nextScanCursor,...dto}=result;
 return json({...dto,nextCursor:nextScanCursor?await cursor.encodeCursor({after:nextScanCursor,actor,status}):null});
 }catch(error){
 const status=error instanceof QueueError&&[400,401,403,404,409,503].includes(error.status)?error.status:500;
 return json({error:status===500?'INTERNAL_ERROR':[403,404].includes(status)?'MISSION_NOT_ACCESSIBLE':error.message},status===403?404:status);
 }
}
