// Owner "Account Management": the same account panel as the Admin Dashboard, limited by the server to employee / manager / accountant accounts.
import {User} from './db';import {UsersPanel} from './admin';
export function AccountManagement({u}:{u:User}){
 return <><h1>Account Management</h1><p style={{color:'var(--mut)'}}>Staff accounts (employee, manager, accountant). Every action is checked again on the server and written to the audit log. Platform administration (all roles, permissions, security logs, password-recovery approval) belongs to the Administrator.</p><UsersPanel u={u} staffOnly={true}/></>}
