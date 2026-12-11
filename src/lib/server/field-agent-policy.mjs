import {createHash} from 'node:crypto';
import {validKey,QueueError} from './whatsapp-queue-policy.mjs';
export const FIELD_AGENTS='motukaFieldAgentsV1';
export function fieldAgentKey(uid){
 if(typeof uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(uid))throw new QueueError(400,'INVALID_AGENT_IDENTITY');
 return createHash('sha256').update(JSON.stringify(['field-agent-v1',uid])).digest('hex');
}
// Proposed fixture-only registry; partner status alone never grants field-agent authority.
export function eligibleFieldAgent({agent,agentKey,user,city,startsAtMs,now}){
 if(!validKey(agentKey)||agent?.schema!=='motuka.field-agent.v1'||agent.fixtureOnly!==true||agent.enabled!==true||agent.agentKey!==agentKey||typeof agent.uid!=='string')return false;
 try{if(fieldAgentKey(agent.uid)!==agentKey)return false;}catch{return false;}
 if(!user||['disabled','blocked'].includes(user.status)||agent.available!==true||!Array.isArray(agent.cities)||!agent.cities.includes(city))return false;
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(startsAtMs)||startsAtMs<=now)return false;
 return Number.isSafeInteger(agent.availableFromMs)&&Number.isSafeInteger(agent.availableUntilMs)&&agent.availableFromMs<=startsAtMs&&agent.availableUntilMs>startsAtMs;
}
export function fieldAgentDto(agent){
 if(typeof agent?.displayName!=='string'||!agent.displayName.trim()||agent.displayName.length>100||!validKey(agent.agentKey))throw new QueueError(409,'INVALID_AGENT_PROFILE');
 return {agentKey:agent.agentKey,displayName:agent.displayName.trim()};
}
