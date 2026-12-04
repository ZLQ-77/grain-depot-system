-- 008 一张调拨单对应多车；每车装载量独立，库存仍按整单核算。
CREATE TABLE IF NOT EXISTS t_transport_plan (
 plan_id BIGINT NOT NULL AUTO_INCREMENT, transfer_id BIGINT NOT NULL,
 request_id VARCHAR(64) NOT NULL, request_hash CHAR(64) NOT NULL,
 route_id BIGINT NOT NULL, quantity DECIMAL(12,2) NOT NULL,
 total_capacity DECIMAL(12,2) NOT NULL, vehicle_count INT NOT NULL,
 requested_groups TEXT NOT NULL, created_by BIGINT NOT NULL, created_at DATETIME NOT NULL,
 PRIMARY KEY(plan_id), UNIQUE KEY uk_plan_transfer(transfer_id), UNIQUE KEY uk_plan_request(request_id),
 CONSTRAINT fk_plan_transfer FOREIGN KEY(transfer_id) REFERENCES t_transfer(transfer_id),
 CONSTRAINT fk_plan_route FOREIGN KEY(route_id) REFERENCES t_route(route_id),
 CONSTRAINT fk_plan_user FOREIGN KEY(created_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_transport_task_load (
 task_id BIGINT NOT NULL, plan_id BIGINT NOT NULL, assigned_quantity DECIMAL(12,2) NOT NULL,
 PRIMARY KEY(task_id), KEY idx_load_plan(plan_id),
 CONSTRAINT fk_load_task FOREIGN KEY(task_id) REFERENCES t_transport_task(task_id),
 CONSTRAINT fk_load_plan FOREIGN KEY(plan_id) REFERENCES t_transport_plan(plan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

