CREATE TABLE IF NOT EXISTS t_enterprise (
enterprise_id BIGINT NOT NULL PRIMARY KEY,enterprise_name VARCHAR(100) NOT NULL,enterprise_type VARCHAR(30) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_warehouse (
warehouse_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,depot_id BIGINT NOT NULL,warehouse_code VARCHAR(40) NOT NULL,
warehouse_name VARCHAR(100) NOT NULL,total_capacity DECIMAL(12,2) NOT NULL,status VARCHAR(20) NOT NULL DEFAULT '正常',remark VARCHAR(200),update_time DATETIME NOT NULL,
UNIQUE KEY uk_warehouse_code(warehouse_code),UNIQUE KEY uk_warehouse_depot(warehouse_id,depot_id),
CONSTRAINT fk_wh_depot FOREIGN KEY(depot_id) REFERENCES t_grain_depot(depot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_user_depot_access (
user_id BIGINT NOT NULL PRIMARY KEY,depot_id BIGINT NOT NULL,
CONSTRAINT fk_access_user FOREIGN KEY(user_id) REFERENCES t_user(user_id),
CONSTRAINT fk_access_depot FOREIGN KEY(depot_id) REFERENCES t_grain_depot(depot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_warehouse_environment_threshold (
threshold_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,warehouse_id BIGINT NOT NULL,
temperature_min DECIMAL(5,2) NOT NULL,temperature_max DECIMAL(5,2) NOT NULL,humidity_min DECIMAL(5,2) NOT NULL,humidity_max DECIMAL(5,2) NOT NULL,
updated_by BIGINT NOT NULL,update_time DATETIME NOT NULL,
UNIQUE KEY uk_wh_environment(warehouse_id),
CONSTRAINT fk_wh_env FOREIGN KEY(warehouse_id) REFERENCES t_warehouse(warehouse_id),
CONSTRAINT fk_wh_env_user FOREIGN KEY(updated_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_foundation_archive (
archive_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,entity_type VARCHAR(40) NOT NULL,legacy_id VARCHAR(40) NOT NULL,
payload LONGTEXT NOT NULL,reason VARCHAR(200) NOT NULL,created_at DATETIME NOT NULL,UNIQUE KEY uk_archive_entity(entity_type,legacy_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_foundation_migration (
version VARCHAR(64) NOT NULL PRIMARY KEY,checksum CHAR(64) NOT NULL,applied_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_stocktake (
stocktake_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,inventory_id BIGINT NOT NULL,
book_quantity DECIMAL(12,2) NOT NULL,actual_quantity DECIMAL(12,2) NOT NULL,difference_quantity DECIMAL(12,2) NOT NULL,
reason VARCHAR(200) NOT NULL,status ENUM('draft','confirmed','cancelled') NOT NULL DEFAULT 'draft',
created_by BIGINT NOT NULL,confirmed_by BIGINT NULL,created_at DATETIME NOT NULL,confirmed_at DATETIME NULL,
request_id VARCHAR(64) NOT NULL,UNIQUE KEY uk_stocktake_request(request_id),
CONSTRAINT fk_stocktake_inventory FOREIGN KEY(inventory_id) REFERENCES t_grain_inventory(inventory_id),
CONSTRAINT fk_stocktake_creator FOREIGN KEY(created_by) REFERENCES t_user(user_id),
CONSTRAINT fk_stocktake_confirmer FOREIGN KEY(confirmed_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_transfer (
transfer_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,source_inventory_id BIGINT NOT NULL,target_warehouse_id BIGINT NOT NULL,
quantity DECIMAL(12,2) NOT NULL,status ENUM('draft','in_transit','received','cancelled') NOT NULL DEFAULT 'draft',
created_by BIGINT NOT NULL,dispatched_by BIGINT NULL,received_by BIGINT NULL,
created_at DATETIME NOT NULL,dispatched_at DATETIME NULL,received_at DATETIME NULL,request_id VARCHAR(64) NOT NULL,remark VARCHAR(200),
UNIQUE KEY uk_transfer_request(request_id),
CONSTRAINT fk_transfer_source FOREIGN KEY(source_inventory_id) REFERENCES t_grain_inventory(inventory_id),
CONSTRAINT fk_transfer_target FOREIGN KEY(target_warehouse_id) REFERENCES t_warehouse(warehouse_id),
CONSTRAINT fk_transfer_creator FOREIGN KEY(created_by) REFERENCES t_user(user_id),
CONSTRAINT fk_transfer_dispatcher FOREIGN KEY(dispatched_by) REFERENCES t_user(user_id),
CONSTRAINT fk_transfer_receiver FOREIGN KEY(received_by) REFERENCES t_user(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_business_flow_ref (
flow_id BIGINT NOT NULL PRIMARY KEY,business_type ENUM('stocktake','transfer') NOT NULL,business_id BIGINT NOT NULL,
phase ENUM('adjustment','dispatch','receipt') NOT NULL,UNIQUE KEY uk_business_phase(business_type,business_id,phase),
CONSTRAINT fk_business_flow FOREIGN KEY(flow_id) REFERENCES t_stock_flow(flow_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS t_user_dispatch_access (user_id BIGINT NOT NULL PRIMARY KEY,enabled TINYINT NOT NULL DEFAULT 0,CONSTRAINT fk_dispatch_access_user FOREIGN KEY(user_id) REFERENCES t_user(user_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
