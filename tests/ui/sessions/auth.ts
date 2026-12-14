import {fn} from './api';
export const accountsApi=(action:string,body:any={})=>fn('admin-accounts',{action,...body});
export const logout=async()=>{(window as any).__loggedOut=true};
