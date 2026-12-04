-- 006 车辆运输与定位模拟基础结构。请使用 db:gps:migrate / db:migrate，勿直接重复执行本文件。
-- 不改库存、调拨单、历史定位时间或账号；旧定位来源保留为 LEGACY。
CREATE TABLE IF NOT EXISTS `t_transport_task` (
 `task_id` BIGINT NOT NULL AUTO_INCREMENT,
 `transfer_id` BIGINT NOT NULL,
 `vehicle_id` BIGINT NOT NULL,
 `route_id` BIGINT NOT NULL,
 `source_depot_id` BIGINT NOT NULL,
 `target_depot_id` BIGINT NOT NULL,
 `status` VARCHAR(20) NOT NULL DEFAULT 'assigned',
 `active_vehicle_id` BIGINT NULL,
 `request_id` VARCHAR(64) NOT NULL,
 `request_hash` CHAR(64) NOT NULL,
 `created_by` BIGINT NOT NULL,
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL,
 `closed_at` DATETIME NULL,
 `close_reason` VARCHAR(200) NULL,
 PRIMARY KEY (`task_id`),
 UNIQUE KEY `uk_transport_transfer` (`transfer_id`),
 UNIQUE KEY `uk_transport_vehicle` (`active_vehicle_id`),
 UNIQUE KEY `uk_transport_request` (`request_id`),
 UNIQUE KEY `uk_transport_identity` (`task_id`,`vehicle_id`,`transfer_id`),
 KEY `idx_transport_scope` (`source_depot_id`,`target_depot_id`,`status`),
 CONSTRAINT `fk_transport_transfer` FOREIGN KEY (`transfer_id`) REFERENCES `t_transfer` (`transfer_id`),
 CONSTRAINT `fk_transport_vehicle` FOREIGN KEY (`vehicle_id`) REFERENCES `t_vehicle` (`vehicle_id`),
 CONSTRAINT `fk_transport_route` FOREIGN KEY (`route_id`) REFERENCES `t_route` (`route_id`),
 CONSTRAINT `fk_transport_source` FOREIGN KEY (`source_depot_id`) REFERENCES `t_grain_depot` (`depot_id`),
 CONSTRAINT `fk_transport_target` FOREIGN KEY (`target_depot_id`) REFERENCES `t_grain_depot` (`depot_id`),
 CONSTRAINT `fk_transport_creator` FOREIGN KEY (`created_by`) REFERENCES `t_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `t_gps_simulation` (
 `simulation_id` BIGINT NOT NULL AUTO_INCREMENT,
 `task_id` BIGINT NOT NULL,
 `active_task_id` BIGINT NULL,
 `status` VARCHAR(20) NOT NULL DEFAULT 'paused',
 `geometry_wgs84` LONGTEXT NOT NULL,
 `geometry_source` VARCHAR(40) NOT NULL,
 `planned_at` DATETIME NOT NULL,
 `planned_distance_km` DECIMAL(12,3) NOT NULL,
 `planned_duration_sec` INT UNSIGNED NOT NULL,
 `progress_m` DECIMAL(14,3) NOT NULL DEFAULT '0.000',
 `time_scale` SMALLINT UNSIGNED NOT NULL DEFAULT '60',
 `speed_kmh` DECIMAL(6,2) NOT NULL DEFAULT '60.00',
 `sequence_no` BIGINT UNSIGNED NOT NULL DEFAULT '0',
 `last_tick_at` DATETIME NULL,
 `simulated_at` DATETIME NULL,
 `request_id` VARCHAR(64) NOT NULL,
 `request_hash` CHAR(64) NOT NULL,
 `created_by` BIGINT NOT NULL,
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL,
 `stop_reason` VARCHAR(200) NULL,
 PRIMARY KEY (`simulation_id`),
 UNIQUE KEY `uk_gps_active_task` (`active_task_id`),
 UNIQUE KEY `uk_gps_request` (`request_id`),
 UNIQUE KEY `uk_gps_simulation_task` (`simulation_id`,`task_id`),
 KEY `idx_gps_simulation_status` (`status`,`simulation_id`),
 CONSTRAINT `fk_gps_simulation_task` FOREIGN KEY (`task_id`) REFERENCES `t_transport_task` (`task_id`),
 CONSTRAINT `fk_gps_simulation_creator` FOREIGN KEY (`created_by`) REFERENCES `t_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `t_vehicle_tracking_alarm` (
 `alarm_id` BIGINT NOT NULL AUTO_INCREMENT,
 `task_id` BIGINT NOT NULL,
 `simulation_id` BIGINT NULL,
 `vehicle_id` BIGINT NOT NULL,
 `kind` VARCHAR(30) NOT NULL,
 `source_type` VARCHAR(20) NOT NULL,
 `status` VARCHAR(20) NOT NULL DEFAULT 'active',
 `active_key` VARCHAR(100) NULL,
 `threshold_snapshot` TEXT NOT NULL,
 `evidence` TEXT NOT NULL,
 `triggered_at` DATETIME NOT NULL,
 `last_seen_at` DATETIME NOT NULL,
 `recovered_at` DATETIME NULL,
 `process_status` VARCHAR(20) NOT NULL DEFAULT 'pending',
 `processed_by` BIGINT NULL,
 `processed_at` DATETIME NULL,
 `process_note` VARCHAR(200) NULL,
 PRIMARY KEY (`alarm_id`),
 UNIQUE KEY `uk_tracking_alarm_active` (`active_key`),
 KEY `idx_tracking_alarm_task` (`task_id`,`status`,`alarm_id`),
 CONSTRAINT `fk_tracking_alarm_task` FOREIGN KEY (`task_id`) REFERENCES `t_transport_task` (`task_id`),
 CONSTRAINT `fk_tracking_alarm_simulation` FOREIGN KEY (`simulation_id`,`task_id`) REFERENCES `t_gps_simulation` (`simulation_id`,`task_id`),
 CONSTRAINT `fk_tracking_alarm_vehicle` FOREIGN KEY (`vehicle_id`) REFERENCES `t_vehicle` (`vehicle_id`),
 CONSTRAINT `fk_tracking_alarm_processor` FOREIGN KEY (`processed_by`) REFERENCES `t_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE t_vehicle_location ADD COLUMN `task_id` BIGINT NULL;
ALTER TABLE t_vehicle_location ADD COLUMN `transfer_id` BIGINT NULL;
ALTER TABLE t_vehicle_location ADD COLUMN `simulation_id` BIGINT NULL;
ALTER TABLE t_vehicle_location ADD COLUMN `source_type` VARCHAR(20) NOT NULL DEFAULT 'LEGACY';
ALTER TABLE t_vehicle_location ADD COLUMN `coordinate_system` VARCHAR(10) NOT NULL DEFAULT 'WGS84';
ALTER TABLE t_vehicle_location ADD COLUMN `sequence_no` BIGINT UNSIGNED NULL;
ALTER TABLE t_vehicle_location ADD COLUMN `received_at` DATETIME NULL;
ALTER TABLE t_vehicle_location ADD UNIQUE KEY `uk_location_sim_sequence` (`simulation_id`,`sequence_no`);
ALTER TABLE t_vehicle_location ADD KEY `idx_location_task_time` (`task_id`,`update_time`,`location_id`);
ALTER TABLE t_vehicle_location ADD CONSTRAINT `fk_location_transport` FOREIGN KEY (`task_id`,`vehicle_id`,`transfer_id`) REFERENCES `t_transport_task` (`task_id`,`vehicle_id`,`transfer_id`);
ALTER TABLE t_vehicle_location ADD CONSTRAINT `fk_location_simulation` FOREIGN KEY (`simulation_id`,`task_id`) REFERENCES `t_gps_simulation` (`simulation_id`,`task_id`);
