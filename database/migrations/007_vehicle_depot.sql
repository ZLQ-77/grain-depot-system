-- 007 车辆归属和登记驻库；登记驻库不是GPS定位，行驶轨迹仍读取定位表。
CREATE TABLE IF NOT EXISTS t_vehicle_depot (
 vehicle_id BIGINT NOT NULL PRIMARY KEY,
 depot_id BIGINT NOT NULL,
 current_depot_id BIGINT NULL,
 updated_by BIGINT NULL,
 updated_at DATETIME NOT NULL,
 KEY idx_vehicle_home (depot_id),
 KEY idx_vehicle_current (current_depot_id),
 CONSTRAINT fk_vehicle_depot_vehicle FOREIGN KEY(vehicle_id) REFERENCES t_vehicle(vehicle_id),
 CONSTRAINT fk_vehicle_depot_home FOREIGN KEY(depot_id) REFERENCES t_grain_depot(depot_id),
 CONSTRAINT fk_vehicle_depot_current FOREIGN KEY(current_depot_id) REFERENCES t_grain_depot(depot_id),
 CONSTRAINT fk_vehicle_depot_updater FOREIGN KEY(updated_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
