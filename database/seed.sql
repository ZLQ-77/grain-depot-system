-- 城市附近的示例经纬度，不代表真实粮库位置。库存、车辆、路线均为虚构演示数据。
SET NAMES utf8mb4;
SET time_zone = '+08:00';
INSERT INTO t_grain_depot (depot_id,depot_code,depot_name,depot_type,area_code,address,longitude,latitude,total_capacity,status,update_time) VALUES
(1,'HB-WH-001','武汉示范粮库','示范库','420100','武汉市示例点位',114.305393,30.593099,20000,'正常',NOW()),
(2,'HB-XG-002','孝感示范粮库','示范库','420900','孝感市示例点位',113.916902,30.924568,15000,'正常',NOW()),
(3,'HB-JZ-003','荆州示范粮库','示范库','421000','荆州市示例点位',112.239741,30.335165,18000,'正常',NOW()),
(4,'HB-HG-004','黄冈示范粮库','示范库','421100','黄冈市示例点位',114.872316,30.453906,10000,'维护中',NOW());
INSERT INTO t_grain_material (material_id,material_code,material_name,grain_type,grade,unit,moisture_standard) VALUES
(1,'WHEAT-01','一级小麦','小麦','一级','吨',12.5),(2,'RICE-01','一级稻谷','稻谷','一级','吨',13.5);
INSERT INTO t_grain_inventory (inventory_id,depot_id,material_id,stock_quantity,available_quantity,storage_capacity,update_time) VALUES
(1,1,1,8000,7600,8000,NOW()),(2,1,2,4000,3800,4000,NOW()),
(3,2,1,6000,5700,6000,NOW()),(4,3,2,9000,8500,9000,NOW());
INSERT INTO t_weather_data (weather_id,area_code,weather_type,temperature,rainfall,wind_level,collect_time,data_source) VALUES
(1,'420100','多云',18.2,0,'2级',NOW(),'模拟数据');
INSERT INTO t_iot_data (iot_id,depot_id,device_code,temperature,humidity,collect_time,data_status) VALUES
(1,1,'S-WH-01',21.6,56.3,NOW(),'正常'),(2,2,'S-XG-01',22.1,58.2,NOW(),'正常');
INSERT INTO t_vehicle (vehicle_id,plate_no,vehicle_type,capacity,driver_name,status) VALUES
(1,'鄂A·示例01','粮食运输车',30,'示例司机甲','运输中'),(2,'鄂A·示例02','粮食运输车',25,'示例司机乙','空闲');
INSERT INTO t_vehicle_location (location_id,vehicle_id,longitude,latitude,speed,transport_status,update_time) VALUES
(1,1,114.1,30.7,52,'运输中',NOW()),(2,2,112.3,30.4,0,'空闲',DATE_SUB(NOW(),INTERVAL 30 HOUR));
INSERT INTO t_route (route_id,route_name,start_depot_id,end_depot_id,distance_km,route_status,remark) VALUES
(1,'武汉—孝感示意线',1,2,65,'正常','示意连线，非导航道路或实际距离'),
(2,'孝感—荆州示意线',2,3,190,'临时封闭','示意连线，非导航道路或实际距离');
-- t_user 由初始化脚本根据 SEED_PASSWORD 生成密码哈希后写入。
