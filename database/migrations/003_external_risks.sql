-- 3号：真实数据与统一预警扩展。
-- 遵循1号约定：不修改已执行的001/002，新增结构用后续版本。
-- 价格/天气/路况/统一风险均带来源、更新时间及可用状态，绝不把模拟值标成实时。

CREATE TABLE IF NOT EXISTS t_market_price (
price_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
depot_id BIGINT NOT NULL,
material_id BIGINT NOT NULL,
price DECIMAL(12,2) NOT NULL,
unit VARCHAR(20) NOT NULL DEFAULT '元/吨',
change_rate DECIMAL(8,4) NOT NULL DEFAULT 0,
baseline_price DECIMAL(12,2) NOT NULL,
source VARCHAR(80) NOT NULL,
collect_time DATETIME NOT NULL,
remark VARCHAR(200),
UNIQUE KEY uk_price_depot_material_time (depot_id, material_id, collect_time),
CONSTRAINT fk_price_depot FOREIGN KEY (depot_id) REFERENCES t_grain_depot(depot_id),
CONSTRAINT fk_price_material FOREIGN KEY (material_id) REFERENCES t_grain_material(material_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_external_snapshot (
snapshot_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
kind VARCHAR(20) NOT NULL,
depot_id BIGINT NULL,
route_id BIGINT NULL,
payload LONGTEXT NOT NULL,
data_source VARCHAR(80) NOT NULL,
available TINYINT NOT NULL DEFAULT 1,
error_message VARCHAR(200),
update_time DATETIME NOT NULL,
INDEX idx_ext_kind_depot (kind, depot_id),
INDEX idx_ext_kind_route (kind, route_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_risk_event (
risk_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
kind VARCHAR(30) NOT NULL,
depot_id BIGINT NOT NULL,
warehouse_id BIGINT NULL,
severity VARCHAR(20) NOT NULL,
status VARCHAR(20) NOT NULL DEFAULT 'active',
message VARCHAR(300) NOT NULL,
advice VARCHAR(300),
evidence LONGTEXT,
source VARCHAR(80) NOT NULL,
trigger_value DECIMAL(12,2),
active_key VARCHAR(120) NOT NULL,
triggered_at DATETIME NOT NULL,
updated_at DATETIME NOT NULL,
recovered_at DATETIME NULL,
UNIQUE KEY uk_risk_active_key (active_key),
INDEX idx_risk_depot_status (depot_id, status, triggered_at),
INDEX idx_risk_kind (kind, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
