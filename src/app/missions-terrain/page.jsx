"use client";
import {useEffect,useState,useRef} from "react";
import {Alert,Box,Button,Chip,CircularProgress,MenuItem,Paper,Stack,TextField,Typography} from "@mui/material";
import {adminApi} from "@/lib/client/admin-api";
function AgentPicker({mission,onAssigned}){
 const [submitting,setSubmitting]=useState(false),[submitError,setSubmitError]=useState('');
 const lock=useRef(false);
 async function confirm(){
 if(lock.current||busy||!items.some(a=>a.agentKey===selected))return;
 lock.current=true;setSubmitting(true);setSubmitError('');
 try{const result=await adminApi('/api/admin/field-missions/'+mission.missionId+'/assign',{method:'POST',body:JSON.stringify({agentKey:selected,expectedVersion:mission.version,expectedAssignmentVersion:mission.assignmentVersion})});
 if(result.missionId!==mission.missionId||result.status!=='assigned'||result.version!==mission.version+1||result.assignmentVersion!==mission.assignmentVersion+1)throw new Error('UNEXPECTED_RESULT');
 onAssigned();
 }catch(e){setSubmitError(({AGENT_SLOT_CONFLICT:'Cet agent a déjà un rendez-vous sur ce créneau.',MISSION_CHANGED:'La mission a changé. Actualisez la liste.',AGENT_UNAVAILABLE:'Cet agent n’est plus disponible.',MISSION_API_DISABLED:'L’affectation de test est désactivée.',MISSION_NOT_ACCESSIBLE:'Vous ne disposez pas des permissions nécessaires.'})[e.message]||'Affectation non confirmée. Actualisez la mission avant de réessayer.');}finally{lock.current=false;setSubmitting(false);}
 }

 const [open,setOpen]=useState(false),[items,setItems]=useState([]),[cursor,setCursor]=useState(null),[next,setNext]=useState(null),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{
 if(!open)return;
 let active=true;
 setBusy(true);setError("");setItems([]);setNext(null);setSelected("");
 const params=new URLSearchParams({limit:"20"});if(cursor)params.set("cursor",cursor);
 adminApi("/api/admin/field-missions/"+mission.missionId+"/agents?"+params.toString()).then(result=>{
 if(!active)return;
 if(result.missionVersion!==mission.version||result.assignmentVersion!==mission.assignmentVersion){setError("La mission a changé. Actualisez la liste.");return;}
 setItems(Array.isArray(result.items)?result.items:[]);setNext(result.nextCursor||null);
 }).catch(()=>{if(active)setError("Impossible de consulter les agents.");}).finally(()=>{if(active)setBusy(false);});
 return ()=>{active=false;};
 },[open,cursor,mission.missionId,mission.version,mission.assignmentVersion]);
 return <Box>
 <Button variant="outlined" disabled={submitting} onClick={()=>{setOpen(v=>!v);setCursor(null);setSelected("");}}>{open?"Fermer":mission.status==="refused"?"Réaffecter la mission":"Rechercher un agent"}</Button>
 {open&&<Stack spacing={2} sx={{mt:2}}>
 <Alert severity="info">Disponibilités déclarées uniquement. Aucun créneau réservé.</Alert>
 {busy&&<CircularProgress size={22}/>}
 {error&&<Alert severity="error">{error}</Alert>}
 {!busy&&!error&&<><TextField select fullWidth label="Agent terrain" value={selected} onChange={e=>setSelected(e.target.value)} disabled={submitting||!items.length}><MenuItem value="">Sélectionner</MenuItem>{items.map(agent=><MenuItem key={agent.agentKey} value={agent.agentKey}>{agent.displayName}</MenuItem>)}</TextField>
 {!items.length&&<Typography variant="body2">Aucun candidat dans cette page.</Typography>}
 <Stack direction="row" spacing={1}><Button disabled={submitting||!cursor} onClick={()=>setCursor(null)}>Première page</Button><Button disabled={submitting||!next} onClick={()=>setCursor(next)}>Suivant</Button></Stack>
 {submitError&&<Alert severity="error">{submitError}</Alert>}
 <Button variant="contained" disabled={submitting||!selected||!!submitError} onClick={confirm}>{submitting?"Affectation en cours…":mission.status==="refused"?"Confirmer la réaffectation":"Confirmer l’affectation"}</Button></>}
 </Stack>}
 </Box>;
}
const labels={awaiting_assignment:"En attente d’affectation",assigned:"Affectée",agent_accepted:"Acceptée",refused:"Refusée",cancelled:"Annulée",sold:"Véhicule vendu"};
export default function FieldMissionsPage(){
 const enabled=process.env.NEXT_PUBLIC_C2_EMULATOR_MODE==="true";
 const [status,setStatus]=useState(""),[cursor,setCursor]=useState(null),[history,setHistory]=useState([]),[next,setNext]=useState(null),[items,setItems]=useState([]),[busy,setBusy]=useState(true),[error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
 if(!enabled)return;
 let active=true;
 setBusy(true);setError("");setItems([]);setNext(null);
 const params=new URLSearchParams({limit:"20"});
 if(status)params.set("status",status);
 if(cursor)params.set("cursor",cursor);
 adminApi("/api/admin/field-missions?"+params.toString()).then(result=>{
 if(active){setItems(Array.isArray(result.items)?result.items:[]);setNext(result.nextCursor||null);}
 }).catch(()=>{if(active)setError("Impossible de consulter les missions. Vérifiez vos permissions ou actualisez la liste.");}).finally(()=>{if(active)setBusy(false);});
 return ()=>{active=false;};
 },[enabled,status,cursor,refresh]);
 if(!enabled)return <Alert severity="info">Le module des missions terrain de test est désactivé.</Alert>;
 return <Box>
 <Typography variant="h4" fontWeight={800} gutterBottom>Missions terrain</Typography>
 <Alert severity="warning" sx={{mb:2}}>Simulation locale uniquement. Affectations fictives uniquement ; aucune notification réelle.</Alert>
 <Paper sx={{p:2,mb:2}}>
 <Stack direction={{xs:"column",sm:"row"}} spacing={2} alignItems={{sm:"center"}}>
 <TextField select label="Statut" value={status} sx={{minWidth:240}} disabled={busy} onChange={e=>{setStatus(e.target.value);setCursor(null);setHistory([]);}}>
 <MenuItem value="">Tous les statuts</MenuItem>{Object.entries(labels).map(([key,label])=><MenuItem key={key} value={key}>{label}</MenuItem>)}
 </TextField>
 <Button disabled={busy} onClick={()=>{setCursor(null);setHistory([]);setRefresh(v=>v+1);}}>Actualiser</Button>
 {busy&&<CircularProgress size={22}/>}
 </Stack></Paper>
 {error&&<Alert severity="error" sx={{mb:2}}>{error}</Alert>}
 {!busy&&!error&&!items.length&&<Typography>Aucune mission autorisée dans cette page. D’autres pages peuvent être disponibles.</Typography>}
 {!busy&&!error&&items.map(item=><Paper key={item.missionId} sx={{p:2,mb:2}}>
 <Stack spacing={1}>
 <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center"><Chip label={labels[item.status]||"Statut inconnu"}/><Typography variant="caption">Mission {item.missionId.slice(0,12)}</Typography></Stack>
 {item.appointment?<><Typography fontWeight={700}>Visite de véhicule</Typography><Typography>{item.appointment.localDateTime.replace("T"," à ")} · {item.appointment.timeZone}</Typography><Typography>{item.appointment.city} — {item.appointment.place}</Typography><Button component="a" href={item.appointment.url} target="_blank" rel="noopener noreferrer" sx={{alignSelf:"flex-start"}}>Voir l’annonce</Button></>:<Typography>Rendez-vous historique non disponible.</Typography>}
 <Typography variant="body2">Agent : {item.status==="refused"?"Dernier agent : refus":item.assigned?"Affecté":"Non affecté"}</Typography>
 {item.status==="agent_accepted"&&item.appointment&&item.presence&&<Stack spacing={1} sx={{pt:1}}>
 <Typography variant="subtitle2">Présence prévue des participants</Typography>
 <Stack direction="row" gap={1} flexWrap="wrap">
 {["buyer","seller"].map(role=><Chip key={role} size="small" variant="outlined" color={item.presence[role]==="expected_present"?"success":"default"} label={(role==="buyer"?"Acheteur":"Vendeur")+" : "+(item.presence[role]==="expected_present"?"présence prévue confirmée":"en attente de réponse")}/>)}
 </Stack><Typography variant="caption" color="text.secondary">Déclarations WhatsApp, non constatées sur le terrain.</Typography>
 </Stack>}
 {item.status==="agent_accepted"&&item.rescheduleReviewOverflow&&<Alert severity="warning">Trop de demandes de report pour cette mission. Une vérification Operations est nécessaire.</Alert>}
 {item.status==="agent_accepted"&&Array.isArray(item.rescheduleRequests)&&item.rescheduleRequests.length>0&&<Stack spacing={1} sx={{pt:2}}>
 <Typography variant="subtitle2">Demandes de report</Typography>
 {item.rescheduleRequests.map(p=><Paper key={p.proposalId} variant="outlined" sx={{p:2}}>
 <Stack spacing={1}>
 <Chip size="small" color="warning" label="Validation Operations en attente" sx={{alignSelf:"flex-start"}}/>
 <Typography variant="body2">Nouveau créneau proposé</Typography>
 <Typography fontWeight={700}>{p.localDateTime.replace("T"," à ")} · {p.timeZone}</Typography>
 <Typography>{p.city} — {p.place}</Typography>
 <Typography variant="caption">Accord acheteur et vendeur enregistré. Le rendez-vous actuel reste inchangé.</Typography>
 <Alert severity="info">Les actions de validation et de réaffectation ne sont pas encore disponibles.</Alert>
 </Stack></Paper>)}
 </Stack>}
 {["awaiting_assignment","refused"].includes(item.status)&&item.appointment&&<AgentPicker key={item.missionId+":"+item.version} mission={item} onAssigned={()=>{setCursor(null);setHistory([]);setRefresh(v=>v+1);}}/> }
 </Stack></Paper>)}
 <Stack direction="row" spacing={2}><Button disabled={busy||!history.length} onClick={()=>{setCursor(history[history.length-1]);setHistory(h=>h.slice(0,-1));}}>Précédent</Button><Button disabled={busy||!next} onClick={()=>{setHistory(h=>[...h,cursor]);setCursor(next);}}>Suivant</Button></Stack>
 </Box>;
}
