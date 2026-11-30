-- 最新综合报告的九张核心表。由 db:init 在所配置数据库中执行。
-- 不含 DROP/TRUNCATE。业务范围和约束见 docs/CONTRACT.md。
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS t_grain_depot (
depot_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
depot_code VARCHAR(30) NOT NULL UNIQUE, depot_name VARCHAR(100) NOT NULL,
depot_type VARCHAR(30), area_code VARCHAR(20) NOT NULL, address VARCHAR(200),
longitude DECIMAL(10,6), latitude DECIMAL(10,6), total_capacity DECIMAL(12,2) NOT NULL,
status VARCHAR(20) NOT NULL DEFAULT '正常', update_time DATETIME NOT NULL,
INDEX idx_depot_area_status (area_code,status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_grain_material (
material_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
material_code VARCHAR(30) NOT NULL UNIQUE, material_name VARCHAR(80) NOT NULL,
grain_type VARCHAR(50), grade VARCHAR(30), unit VARCHAR(20) NOT NULL DEFAULT '吨',
moisture_standard DECIMAL(5,2), remark VARCHAR(200)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_grain_inventory (
inventory_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
depot_id BIGINT NOT NULL, material_id BIGINT NOT NULL,
stock_quantity DECIMAL(12,2) NOT NULL DEFAULT 0, available_quantity DECIMAL(12,2) NOT NULL DEFAULT 0,
storage_capacity DECIMAL(12,2) NOT NULL DEFAULT 0, update_time DATETIME NOT NULL, remark VARCHAR(200),
UNIQUE KEY uk_inventory_depot_material (depot_id,material_id),
CONSTRAINT fk_inventory_depot FOREIGN KEY (depot_id) REFERENCES t_grain_depot(depot_id),
CONSTRAINT fk_inventory_material FOREIGN KEY (material_id) REFERENCES t_grain_material(material_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_weather_data (
weather_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
area_code VARCHAR(20) NOT NULL, weather_type VARCHAR(50), temperature DECIMAL(5,2),
rainfall DECIMAL(6,2), wind_level VARCHAR(20), collect_time DATETIME NOT NULL, data_source VARCHAR(80),
INDEX idx_weather_area_time (area_code,collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_iot_data (
iot_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
depot_id BIGINT NULL, device_code VARCHAR(50) NOT NULL, temperature DECIMAL(5,2),
humidity DECIMAL(5,2), collect_time DATETIME NOT NULL, data_status VARCHAR(20) NOT NULL DEFAULT '正常',
INDEX idx_iot_depot_time (depot_id,collect_time),
CONSTRAINT fk_iot_depot FOREIGN KEY (depot_id) REFERENCES t_grain_depot(depot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_vehicle (
vehicle_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
plate_no VARCHAR(30) NOT NULL UNIQUE, vehicle_type VARCHAR(50), capacity DECIMAL(10,2),
driver_name VARCHAR(50), driver_phone VARCHAR(30), status VARCHAR(20) NOT NULL DEFAULT '空闲'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_vehicle_location (
location_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
vehicle_id BIGINT NOT NULL, longitude DECIMAL(10,6) NOT NULL, latitude DECIMAL(10,6) NOT NULL,
speed DECIMAL(6,2), transport_status VARCHAR(30) NOT NULL DEFAULT '空闲', update_time DATETIME NOT NULL,
INDEX idx_location_vehicle_time (vehicle_id,update_time),
CONSTRAINT fk_location_vehicle FOREIGN KEY (vehicle_id) REFERENCES t_vehicle(vehicle_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_route (
route_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, route_name VARCHAR(100) NOT NULL,
start_depot_id BIGINT NOT NULL, end_depot_id BIGINT NOT NULL, distance_km DECIMAL(10,2),
route_status VARCHAR(20) NOT NULL DEFAULT '正常', remark VARCHAR(200),
CONSTRAINT fk_route_start FOREIGN KEY (start_depot_id) REFERENCES t_grain_depot(depot_id),
CONSTRAINT fk_route_end FOREIGN KEY (end_depot_id) REFERENCES t_grain_depot(depot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS t_user (
user_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, username VARCHAR(50) NOT NULL UNIQUE,
password VARCHAR(100) NOT NULL, real_name VARCHAR(50), role VARCHAR(30) NOT NULL,
phone VARCHAR(30), status VARCHAR(20) NOT NULL DEFAULT '正常', create_time DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
