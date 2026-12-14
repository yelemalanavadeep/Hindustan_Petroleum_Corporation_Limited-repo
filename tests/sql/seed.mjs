// A small but complete data set: every restorable table has rows, including awkward values (unicode, quotes, formulas, decimals).
export const ID={owner:'00000000-0000-4000-8000-000000000001',admin:'00000000-0000-4000-8000-000000000002',admin2:'00000000-0000-4000-8000-000000000003',emp:'00000000-0000-4000-8000-000000000004'};
export async function seed(db){
 for(const [k,code,name,role] of [['owner','OWN001','Owner','OWNER'],['admin','ADM001','Authorized Admin','ADMIN'],['admin2','ADM002','Other Admin','ADMIN'],['emp','EMP001','Ravi ರವಿ','EMPLOYEE']]){
  await db.query('insert into auth.users(id) values($1)',[ID[k]]);
  await db.query("insert into profiles(id,user_code,full_name,role,active,status,must_change_password,login_alias,mfa_required) values($1,$2,$3,$4,true,'ACTIVE',false,$5,$6)",[ID[k],code,name,role,code+'@x.invalid',role==='ADMIN'])}
 await db.query('insert into data_erase_admins(profile_id,authorized_by) values($1,$2)',[ID.admin,ID.owner]);
 await db.exec(`insert into fuel_types(code,name) values('PET','Petrol'),('DSL','Diesel') on conflict do nothing; insert into nozzles(id,dispenser,fuel_code) values('N1','D1','PET') on conflict do nothing;`);
 const e=ID.emp,o=ID.owner;
 await db.exec(`
 insert into fuel_rates(fuel_code,rate,effective_from,reason) values('PET',100.50,'2025-01-01','old'),('PET',107.25,'2026-01-01','current'),('DSL',95.10,'2026-01-01','current');
 insert into transactions(idempotency_key,employee_id,fuel_code,rate,entered_mode,entered_value,litres,amount,calc_version,payment_method,nozzle_id,vehicle_type,notes)
   select gen_random_uuid(),'${e}','PET',107.25,'amount',100.50,0.937063,100.50,'v1','Cash','N1','Car',E'x,"y"\\n=SUM(1) ₹' from generate_series(1,5);
 insert into corrections(transaction_id,requested_by,reason,requested_change) select id,'${e}','wrong','amount' from transactions limit 1;
 insert into transaction_edits(transaction_id,txn_no,rev,request_key,edited_by,reason,prev,next) select id,txn_no,1,gen_random_uuid(),'${o}','fix','{"amount":100.50}','{"amount":101}' from transactions limit 1;
 insert into attendance(employee_id,work_date,clock_in,clock_out,clock_in_at) values('${e}','2026-10-01','09:00','17:00','2026-10-01 03:30+00'),('${e}','2026-10-02','09:05','17:10',null);
 insert into attendance_breaks(attendance_id,started,ended) select id,'13:00','13:30' from attendance;
 insert into attendance_audit(attendance_id,employee_id,work_date,action,actor,prev,next) select id,'${e}',work_date,'CANCEL_CLOCK_OUT','${o}','{}','{}' from attendance;
 insert into attendance_corrections(employee_id,work_date,clock_in,reason) values('${e}','2026-10-03','09:00','forgot');
 insert into shift_history(employee_id,to_shift) values('${e}','Morning');
 insert into fuel_deliveries(fuel_code,supplier,quantity,price,created_by) values('PET','BPCL',5000.500,100,'${o}');
 insert into tank_dips(fuel_code,expected,actual,created_by) values('PET',5000,4990.250,'${o}');
 insert into nozzle_readings(nozzle_id,read_date,shift,opening,closing,litres,created_by) values('N1','2026-10-01','Morning',10,20,10,'${o}');
 insert into shift_reconciliations(employee_id,shift_date,expected,actual,diff) values('${e}','2026-10-01','{"Cash":100.5}','{"Cash":100}',-0.5);
 insert into expenses(title,category,amount,expense_date,receipt_name,receipt_data,created_by) values('Tea, "snacks"','Misc',50.00,'2026-10-01','r.png','data:image/png;base64,iVBORw0KGgo=','${o}');
 insert into audit_log(user_id,user_code,action,module,next) values('${o}','OWN001','Added expense','Expenses','{"a":1.50}');
 with b as (insert into import_batches(kind,total,created_by) values('tx',1,'${o}') returning id) insert into import_rows(fingerprint,batch_id,kind) select 'fp-1',id,'tx' from b;`);
}
