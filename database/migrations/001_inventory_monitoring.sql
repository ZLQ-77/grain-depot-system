-- 001: 必做库存流水/阈值及温湿度告警。仅新增表，不删除或重写原九表。
-- 使用 npm run db:migrate 执行以获得备份、并发锁、结构检查和版本记录。

CREATE TABLE IF NOT EXISTS t_stock_flow (
flow_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
inventory_id BIGINT NOT NULL,
flow_type ENUM('in','out') NOT NULL,
quantity DECIMAL(12,2) NOT NULL,
before_stock DECIMAL(12,2) NOT NULL,
after_stock DECIMAL(12,2) NOT NULL,
before_available DECIMAL(12,2) NOT NULL,
after_available DECIMAL(12,2) NOT NULL,
operation_time DATETIME NOT NULL,
operator_user_id BIGINT NOT NULL,
request_id VARCHAR(64) NOT NULL,
remark VARCHAR(200) NULL,
created_at DATETIME NOT NULL,
UNIQUE KEY uk_flow_request (request_id),
INDEX idx_flow_inventory_time (inventory_id,operation_time),
INDEX idx_flow_operation_time (operation_time),
CONSTRAINT fk_flow_inventory FOREIGN KEY (inventory_id) REFERENCES t_grain_inventory(inventory_id),
CONSTRAINT fk_flow_operator FOREIGN KEY (operator_user_id) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_inventory_threshold (
threshold_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
inventory_id BIGINT NOT NULL,
min_quantity DECIMAL(12,2) NOT NULL,
updated_by BIGINT NOT NULL,
update_time DATETIME NOT NULL,
UNIQUE KEY uk_inventory_threshold (inventory_id),
CONSTRAINT fk_threshold_inventory FOREIGN KEY (inventory_id) REFERENCES t_grain_inventory(inventory_id),
CONSTRAINT fk_inventory_threshold_user FOREIGN KEY (updated_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_environment_threshold (
threshold_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
depot_id BIGINT NOT NULL,
temperature_min DECIMAL(5,2) NOT NULL,
temperature_max DECIMAL(5,2) NOT NULL,
humidity_min DECIMAL(5,2) NOT NULL,
humidity_max DECIMAL(5,2) NOT NULL,
updated_by BIGINT NOT NULL,
update_time DATETIME NOT NULL,
UNIQUE KEY uk_environment_depot (depot_id),
CONSTRAINT fk_environment_depot FOREIGN KEY (depot_id) REFERENCES t_grain_depot(depot_id),
CONSTRAINT fk_environment_threshold_user FOREIGN KEY (updated_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_alarm_event (
alarm_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
kind ENUM('stock','temperature','humidity') NOT NULL,
depot_id BIGINT NOT NULL,
inventory_id BIGINT NULL,
source_iot_id BIGINT NULL,
trigger_value DECIMAL(12,2) NOT NULL,
latest_value DECIMAL(12,2) NOT NULL,
lower_limit_snapshot DECIMAL(12,2) NULL,
upper_limit_snapshot DECIMAL(12,2) NULL,
status ENUM('active','recovered') NOT NULL DEFAULT 'active',
triggered_at DATETIME NOT NULL,
last_seen_at DATETIME NOT NULL,
last_sample_time DATETIME NOT NULL,
recovered_at DATETIME NULL,
active_key VARCHAR(100) NULL,
UNIQUE KEY uk_alarm_active (active_key),
INDEX idx_alarm_depot_status_time (depot_id,status,triggered_at),
INDEX idx_alarm_inventory_time (inventory_id,triggered_at),
INDEX idx_alarm_kind_time (kind,triggered_at),
CONSTRAINT fk_alarm_depot FOREIGN KEY (depot_id) REFERENCES t_grain_depot(depot_id),
CONSTRAINT fk_alarm_inventory FOREIGN KEY (inventory_id) REFERENCES t_grain_inventory(inventory_id),
CONSTRAINT fk_alarm_iot FOREIGN KEY (source_iot_id) REFERENCES t_iot_data(iot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
