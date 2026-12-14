export const can=(u:any,p:string)=>!!u&&!!u.perms&&u.perms.includes(p);
export type User=any;
