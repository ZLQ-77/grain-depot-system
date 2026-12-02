const ddl=`CREATE TABLE IF NOT EXISTS t_user_registration (
 user_id BIGINT NOT NULL PRIMARY KEY,
 requested_role VARCHAR(20) NOT NULL,
 requested_depot_id BIGINT NULL,
 request_note VARCHAR(200) NULL,
 review_status VARCHAR(20) NOT NULL DEFAULT 'pending',
 reviewed_by BIGINT NULL, reviewed_at DATETIME NULL, review_note VARCHAR(200) NULL,
 approved_role VARCHAR(20) NULL, approved_depot_id BIGINT NULL,
 created_at DATETIME NOT NULL,
 CONSTRAINT fk_registration_user FOREIGN KEY(user_id) REFERENCES t_user(user_id),
 CONSTRAINT fk_registration_depot FOREIGN KEY(requested_depot_id) REFERENCES t_grain_depot(depot_id),
 CONSTRAINT fk_registration_reviewer FOREIGN KEY(reviewed_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
export async function upgradeRegistration(connection,{log=console.log}={}) {
 await connection.query(ddl);
 const [rows]=await connection.query('SHOW COLUMNS FROM t_user_registration');
 const expected={user_id:'bigint',requested_role:'varchar(20)',requested_depot_id:'bigint',request_note:'varchar(200)',review_status:'varchar(20)',reviewed_by:'bigint',reviewed_at:'datetime',review_note:'varchar(200)',approved_role:'varchar(20)',approved_depot_id:'bigint',created_at:'datetime'};
 if(rows.length!==Object.keys(expected).length)throw new Error('005注册申请表结构冲突');
 for(const [name,type]of Object.entries(expected)){const row=rows.find(r=>r.Field===name);if(!row||String(row.Type).toLowerCase().replace(/bigint\(\d+\)/g,'bigint')!==type)throw new Error('005注册申请表结构冲突: '+name);}
 log('005岗位注册申请表已就绪');
}
