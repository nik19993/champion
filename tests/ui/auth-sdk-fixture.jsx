// The real Supabase browser client and AuthGate, with synthetic HTTP responses.
// Every Supabase fetch is handled here; page routing also blocks any real API request.
import {createRoot} from 'react-dom/client';
import {AuthGate} from '../../components/auth/auth-gate';
import {getSupabaseBrowserClient} from '../../lib/supabase/client';
const qa={mode:'invalid',calls:[]};window.authSdkQa=qa;
const nativeFetch=globalThis.fetch.bind(globalThis);
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','x-supabase-api-version':'2024-01-01'}});
const user={id:'00000000-0000-4000-8000-000000000041',aud:'authenticated',role:'authenticated',email:'synthetic@example.test',app_metadata:{providers:['email']},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
function syntheticSession(expired=false){
 const part=value=>btoa(JSON.stringify(value)).replaceAll('=','').replaceAll('+','-').replaceAll('/','_');
 const now=Math.floor(Date.now()/1000),exp=now+(expired?-3600:3600);
 return{access_token:`${part({alg:'HS256',typ:'JWT'})}.${part({sub:user.id,aud:'authenticated',role:'authenticated',exp,iat:now})}.synthetic-only`,refresh_token:'synthetic-refresh-only',token_type:'bearer',expires_in:3600,expires_at:exp,user};
}
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
 if(!url.hostname.endsWith('.supabase.co'))return nativeFetch(input,init);
 const body=typeof init?.body==='string'?JSON.parse(init.body):{};qa.calls.push({path:url.pathname,grant:url.searchParams.get('grant_type'),body});
 if(url.pathname==='/auth/v1/token'){
  if(url.searchParams.get('grant_type')==='refresh_token')return response({code:'refresh_token_not_found',message:'Synthetic expired refresh token'},400);
  if(qa.mode==='pending')return new Promise((_,reject)=>{if(init.signal.aborted)reject(init.signal.reason);else init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});});
  if(qa.mode==='network')throw new TypeError('Synthetic failed fetch');
  if(qa.mode==='rate')return response({code:'over_request_rate_limit',message:'Synthetic rate limit'},429);
  if(qa.mode==='server')return response({message:'Synthetic service failure'},503);
  if(qa.mode==='unconfirmed')return response({code:'email_not_confirmed',message:'Synthetic unconfirmed email'},400);
  if(qa.mode==='malformed')return new Response('<html>Synthetic proxy error</html>',{status:200});
  if(qa.mode==='success'){
   // Deliberately unsigned fixture token. It never leaves this isolated page.
   return response(syntheticSession());
  }
  return response({code:'invalid_credentials',message:'Invalid login credentials'},400);
 }
 if(url.pathname==='/auth/v1/user')return response(user);
 if(url.pathname==='/auth/v1/recover')return response({});
 if(url.pathname==='/auth/v1/logout')return response({});
 if(url.pathname==='/rest/v1/profiles')return response([{id:user.id,full_name:'Тестовий тренер',role:'coach',status:'active',must_change_password:false}]);
 throw new Error('Unexpected synthetic API route '+url.pathname);
};
const stale=new URL(location.href).searchParams.get('stale');
if(stale)localStorage.setItem('sb-synthetic-auth-qa-auth-token',stale==='corrupt'?'{corrupt':JSON.stringify(syntheticSession(true)));
qa.client=getSupabaseBrowserClient();
createRoot(document.getElementById('root')).render(<AuthGate/>);
