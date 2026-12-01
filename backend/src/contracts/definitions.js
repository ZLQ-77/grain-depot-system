// 单一接口约定；修改后执行 npm run contracts:build。
export const schemas = {
  "Id": {
    "type": "string",
    "pattern": "^[1-9][0-9]{0,18}$",
    "maxLength": 19,
    "description": "正整数字符串，最大9223372036854775807"
  },
  "Quantity": {
    "oneOf": [
      {
        "type": "number",
        "minimum": 0,
        "maximum": 9999999999.99,
        "multipleOf": 0.01
      },
      {
        "type": "string",
        "pattern": "^(0|[1-9][0-9]{0,9})(\\.[0-9]{1,2})?$"
      }
    ],
    "description": "吨，最多2位小数；推荐传字符串"
  },
  "PositiveQuantity": {
    "oneOf": [
      {
        "type": "number",
        "minimum": 0.01,
        "maximum": 9999999999.99,
        "multipleOf": 0.01
      },
      {
        "type": "string",
        "pattern": "^(?:0\\.(?:0[1-9]|[1-9][0-9]?)|[1-9][0-9]{0,9}(?:\\.[0-9]{1,2})?)$"
      }
    ],
    "description": "必须大于0，最多2位小数"
  },
  "Timestamp": {
    "type": "string",
    "format": "date-time",
    "description": "必须携带Z或±HH:MM，数据库按北京时间存储"
  },
  "DepotWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_code": {
        "type": "string",
        "maxLength": 30
      },
      "depot_name": {
        "type": "string",
        "maxLength": 100
      },
      "depot_type": {
        "type": "string",
        "maxLength": 30
      },
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{6}$"
      },
      "address": {
        "type": "string",
        "maxLength": 200
      },
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "total_capacity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "status": {
        "type": "string",
        "maxLength": 20,
        "enum": [
          "正常",
          "维护中",
          "停用"
        ]
      }
    },
    "required": [
      "depot_code",
      "depot_name",
      "area_code",
      "longitude",
      "latitude",
      "total_capacity"
    ]
  },
  "MaterialWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "material_code": {
        "type": "string",
        "maxLength": 30
      },
      "material_name": {
        "type": "string",
        "maxLength": 80
      },
      "grain_type": {
        "type": "string",
        "maxLength": 50
      },
      "grade": {
        "type": "string",
        "maxLength": 30
      },
      "unit": {
        "type": "string",
        "enum": [
          "吨"
        ]
      },
      "moisture_standard": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "material_code",
      "material_name"
    ]
  },
  "InventoryCreate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "depot_id",
      "material_id"
    ]
  },
  "StockFlowCreate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "inventory_id": {
        "$ref": "#/components/schemas/Id"
      },
      "flow_type": {
        "type": "string",
        "enum": [
          "in",
          "out"
        ]
      },
      "quantity": {
        "$ref": "#/components/schemas/PositiveQuantity"
      },
      "operation_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "request_id": {
        "type": "string",
        "pattern": "^[A-Za-z0-9_-]{8,64}$"
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "inventory_id",
      "flow_type",
      "quantity",
      "operation_time",
      "request_id"
    ]
  },
  "InventoryThresholdWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "min_quantity": {
        "$ref": "#/components/schemas/Quantity"
      }
    },
    "required": [
      "min_quantity"
    ]
  },
  "EnvironmentThresholdWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "temperature_min": {
        "type": "number",
        "minimum": -60,
        "maximum": 100
      },
      "temperature_max": {
        "type": "number",
        "minimum": -60,
        "maximum": 100
      },
      "humidity_min": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "humidity_max": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      }
    },
    "required": [
      "temperature_min",
      "temperature_max",
      "humidity_min",
      "humidity_max"
    ]
  },
  "IotWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "device_code": {
        "type": "string",
        "maxLength": 50
      },
      "temperature": {
        "type": "number",
        "minimum": -60,
        "maximum": 100
      },
      "humidity": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "collect_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    },
    "required": [
      "depot_id",
      "device_code",
      "temperature",
      "humidity"
    ]
  },
  "SimulateIot": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "count": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100
      }
    },
    "required": [
      "depot_id"
    ]
  },
  "WeatherWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{6}$"
      },
      "weather_type": {
        "type": "string",
        "maxLength": 50
      },
      "temperature": {
        "type": "number",
        "minimum": -60,
        "maximum": 100
      },
      "rainfall": {
        "type": "number",
        "minimum": 0,
        "maximum": 9999.99
      },
      "wind_level": {
        "type": "string",
        "maxLength": 20
      },
      "collect_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "data_source": {
        "type": "string",
        "maxLength": 80
      }
    },
    "required": [
      "area_code",
      "weather_type",
      "temperature",
      "rainfall"
    ]
  },
  "LocationWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "vehicle_id": {
        "$ref": "#/components/schemas/Id"
      },
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "speed": {
        "type": "number",
        "minimum": 0,
        "maximum": 300
      },
      "transport_status": {
        "type": "string",
        "enum": [
          "空闲",
          "运输中",
          "已到达"
        ]
      },
      "update_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    },
    "required": [
      "vehicle_id",
      "longitude",
      "latitude",
      "transport_status"
    ]
  },
  "VehicleWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "plate_no": {
        "type": "string",
        "maxLength": 30
      },
      "vehicle_type": {
        "type": "string",
        "maxLength": 50
      },
      "capacity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "driver_name": {
        "type": "string",
        "maxLength": 50
      },
      "driver_phone": {
        "type": "string",
        "maxLength": 30
      },
      "status": {
        "type": "string",
        "maxLength": 20,
        "enum": [
          "空闲",
          "运输中",
          "已到达",
          "停用"
        ]
      }
    },
    "required": [
      "plate_no",
      "capacity"
    ]
  },
  "RouteWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "route_name": {
        "type": "string",
        "maxLength": 100
      },
      "start_depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "end_depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "distance_km": {
        "$ref": "#/components/schemas/Quantity"
      },
      "route_status": {
        "type": "string",
        "maxLength": 20,
        "enum": [
          "正常",
          "临时封闭",
          "废弃"
        ]
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "route_name",
      "start_depot_id",
      "end_depot_id"
    ]
  },
  "UserCreate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "username": {
        "type": "string",
        "pattern": "^[A-Za-z0-9_-]{3,50}$"
      },
      "password": {
        "type": "string",
        "minLength": 8,
        "maxLength": 128
      },
      "real_name": {
        "type": "string",
        "maxLength": 50
      },
      "role": {
        "type": "string",
        "enum": [
          "系统管理员",
          "粮库管理员",
          "调度员"
        ]
      },
      "phone": {
        "type": "string",
        "maxLength": 30
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "停用"
        ]
      }
    },
    "required": [
      "username",
      "password",
      "role"
    ]
  },
  "UserUpdate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "password": {
        "type": "string",
        "minLength": 8,
        "maxLength": 128
      },
      "real_name": {
        "type": "string",
        "maxLength": 50
      },
      "role": {
        "type": "string",
        "enum": [
          "系统管理员",
          "粮库管理员",
          "调度员"
        ]
      },
      "phone": {
        "type": "string",
        "maxLength": 30
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "停用"
        ]
      }
    },
    "required": []
  },
  "Login": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "username": {
        "type": "string",
        "minLength": 1,
        "maxLength": 50
      },
      "password": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      }
    },
    "required": [
      "username",
      "password"
    ]
  },
  "Error": {
    "type": "object",
    "properties": {
      "code": {
        "type": "integer"
      },
      "message": {
        "type": "string"
      },
      "data": {
        "nullable": true
      },
      "request_id": {
        "type": "string"
      }
    }
  },
  "User": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
        "phone": {"type":"string"},
        "status": {"type":"string","enum":["正常","停用"]},
        "create_time": {"type":"string","format":"date-time","nullable":true},
      "user_id": {
        "$ref": "#/components/schemas/Id"
      },
      "username": {
        "type": "string"
      },
      "real_name": {
        "type": "string"
      },
      "role": {
        "type": "string"
      },
      "permissions": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    },
    "required": [
      "user_id",
      "username",
      "real_name",
      "role",
      "permissions"
    ]
  },
  "InventoryThreshold": {
    "type": "object",
    "properties": {
      "threshold_id": {
        "$ref": "#/components/schemas/Id"
      },
      "inventory_id": {
        "$ref": "#/components/schemas/Id"
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "min_quantity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "configured": {
        "type": "boolean"
      },
      "is_low": {
        "type": "boolean"
      },
      "updated_by": {
        "$ref": "#/components/schemas/Id"
      },
      "update_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    }
  },
  "StockFlow": {
    "type": "object",
    "properties": {
      "flow_id": {
        "$ref": "#/components/schemas/Id"
      },
      "inventory_id": {
        "$ref": "#/components/schemas/Id"
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "flow_type": {
        "type": "string",
        "enum": [
          "in",
          "out"
        ]
      },
      "quantity": {
        "$ref": "#/components/schemas/PositiveQuantity"
      },
      "before_stock": {
        "$ref": "#/components/schemas/Quantity"
      },
      "after_stock": {
        "$ref": "#/components/schemas/Quantity"
      },
      "before_available": {
        "$ref": "#/components/schemas/Quantity"
      },
      "after_available": {
        "$ref": "#/components/schemas/Quantity"
      },
      "operation_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "operator_user_id": {
        "$ref": "#/components/schemas/Id"
      },
      "operator_name": {
        "type": "string"
      },
      "request_id": {
        "type": "string"
      },
      "remark": {
        "type": "string"
      },
      "created_at": {
        "$ref": "#/components/schemas/Timestamp"
      }
    }
  },
  "EnvironmentThreshold": {
    "type": "object",
    "properties": {
      "threshold_id": {
        "$ref": "#/components/schemas/Id"
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "temperature_min": {
        "type": "number"
      },
      "temperature_max": {
        "type": "number"
      },
      "humidity_min": {
        "type": "number"
      },
      "humidity_max": {
        "type": "number"
      },
      "configured": {
        "type": "boolean"
      },
      "updated_by": {
        "$ref": "#/components/schemas/Id"
      },
      "update_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    }
  },
  "Alarm": {
    "type": "object",
    "properties": {
      "alarm_id": {
        "$ref": "#/components/schemas/Id"
      },
      "kind": {
        "type": "string",
        "enum": [
          "stock",
          "temperature",
          "humidity"
        ]
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "inventory_id": {
        "$ref": "#/components/schemas/Id",
        "nullable": true
      },
      "material_id": {
        "$ref": "#/components/schemas/Id",
        "nullable": true
      },
      "status": {
        "type": "string",
        "enum": [
          "active",
          "recovered"
        ]
      },
      "trigger_value": {
        "type": "number"
      },
      "latest_value": {
        "type": "number"
      },
      "lower_limit_snapshot": {
        "type": "number",
        "nullable": true
      },
      "upper_limit_snapshot": {
        "type": "number",
        "nullable": true
      },
      "triggered_at": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "last_seen_at": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "last_sample_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "recovered_at": {
        "$ref": "#/components/schemas/Timestamp",
        "nullable": true
      }
    }
  },
  "MonitoringLatest": {
    "type": "object",
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "latest_iot": {
        "type": "object",
        "nullable": true
      },
      "threshold": {
        "$ref": "#/components/schemas/EnvironmentThreshold",
        "nullable": true
      },
      "temperature_status": {
        "type": "string",
        "enum": [
          "normal",
          "low",
          "high",
          "unconfigured",
          "no_data",
          "stale"
        ]
      },
      "humidity_status": {
        "type": "string",
        "enum": [
          "normal",
          "low",
          "high",
          "unconfigured",
          "no_data",
          "stale"
        ]
      },
      "is_stale": {
        "type": "boolean"
      },
      "active_alarms": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/Alarm"
        }
      }
    }
  },
  "InventoryReport": {
    "type": "object",
    "properties": {
      "as_of": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "summary": {
        "type": "object",
        "properties": {
          "stock_quantity": {
            "$ref": "#/components/schemas/Quantity"
          },
          "available_quantity": {
            "$ref": "#/components/schemas/Quantity"
          },
          "inventory_count": {
            "type": "integer"
          },
          "low_inventory_count": {
            "type": "integer"
          }
        }
      },
      "items": {
        "type": "array",
        "items": {
          "type": "object"
        }
      },
      "total": {
        "type": "integer"
      },
      "page": {
        "type": "integer"
      },
      "page_size": {
        "type": "integer"
      }
    }
  },
  "FlowReport": {
    "type": "object",
    "properties": {
      "summary": {
        "type": "object",
        "properties": {
          "in_quantity": {
            "$ref": "#/components/schemas/Quantity"
          },
          "out_quantity": {
            "$ref": "#/components/schemas/Quantity"
          },
          "net_quantity": {
            "type": "number"
          },
          "flow_count": {
            "type": "integer"
          }
        }
      },
      "items": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/StockFlow"
        }
      },
      "total": {
        "type": "integer"
      },
      "page": {
        "type": "integer"
      },
      "page_size": {
        "type": "integer"
      }
    }
  },
  "AlarmReport": {
    "type": "object",
    "properties": {
      "summary": {
        "type": "object",
        "properties": {
          "event_count": {
            "type": "integer"
          },
          "active_count": {
            "type": "integer"
          },
          "recovered_count": {
            "type": "integer"
          }
        }
      },
      "items": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/Alarm"
        }
      },
      "total": {
        "type": "integer"
      },
      "page": {
        "type": "integer"
      },
      "page_size": {
        "type": "integer"
      }
    }
  },
  "Depot": {
    "type": "object",
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "depot_code": {
        "type": "string",
        "maxLength": 30
      },
      "depot_name": {
        "type": "string",
        "maxLength": 100
      },
      "depot_type": {
        "type": "string",
        "maxLength": 30
      },
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{6}$"
      },
      "address": {
        "type": "string",
        "maxLength": 200
      },
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "total_capacity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "status": {
        "type": "string",
        "maxLength": 20,
        "enum": [
          "正常",
          "维护中",
          "停用"
        ]
      },
      "update_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    }
  },
  "Material": {
    "type": "object",
    "properties": {
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_code": {
        "type": "string",
        "maxLength": 30
      },
      "material_name": {
        "type": "string",
        "maxLength": 80
      },
      "grain_type": {
        "type": "string",
        "maxLength": 50
      },
      "grade": {
        "type": "string",
        "maxLength": 30
      },
      "unit": {
        "type": "string",
        "enum": [
          "吨"
        ]
      },
      "moisture_standard": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    }
  },
  "Inventory": {
    "type": "object",
    "properties": {
      "inventory_id": {
        "$ref": "#/components/schemas/Id"
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "stock_quantity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "available_quantity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "storage_capacity": {
        "$ref": "#/components/schemas/Quantity",
        "description": "已占用库容（吨），本阶段等于stock_quantity，由出入库同步赋值，禁止前端编辑；容量上限为粮库total_capacity。"
      },
      "update_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "remark": {
        "type": "string",
        "nullable": true
      }
    }
  },
  "Weather": {
    "type": "object",
    "properties": {
      "weather_id": {
        "$ref": "#/components/schemas/Id"
      },
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{6}$"
      },
      "weather_type": {
        "type": "string",
        "maxLength": 50
      },
      "temperature": {
        "type": "number",
        "minimum": -60,
        "maximum": 100
      },
      "rainfall": {
        "type": "number",
        "minimum": 0,
        "maximum": 9999.99
      },
      "wind_level": {
        "type": "string",
        "maxLength": 20
      },
      "collect_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "data_source": {
        "type": "string",
        "maxLength": 80
      }
    }
  },
  "Iot": {
    "type": "object",
    "properties": {
      "iot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "device_code": {
        "type": "string",
        "maxLength": 50
      },
      "temperature": {
        "type": "number",
        "minimum": -60,
        "maximum": 100
      },
      "humidity": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "collect_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "data_status": {
        "type": "string",
        "enum": [
          "正常",
          "关联异常",
          "时间补填"
        ]
      }
    }
  },
  "Vehicle": {
    "type": "object",
    "properties": {
      "vehicle_id": {
        "$ref": "#/components/schemas/Id"
      },
      "plate_no": {
        "type": "string",
        "maxLength": 30
      },
      "vehicle_type": {
        "type": "string",
        "maxLength": 50
      },
      "capacity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "driver_name": {
        "type": "string",
        "maxLength": 50
      },
      "driver_phone": {
        "type": "string",
        "maxLength": 30
      },
      "status": {
        "type": "string",
        "maxLength": 20,
        "enum": [
          "空闲",
          "运输中",
          "已到达",
          "停用"
        ]
      }
    }
  },
  "Location": {
    "type": "object",
    "properties": {
      "location_id": {
        "$ref": "#/components/schemas/Id"
      },
      "vehicle_id": {
        "$ref": "#/components/schemas/Id"
      },
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "speed": {
        "type": "number",
        "minimum": 0,
        "maximum": 300
      },
      "transport_status": {
        "type": "string",
        "enum": [
          "空闲",
          "运输中",
          "已到达"
        ]
      },
      "update_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    }
  },
  "Route": {
    "type": "object",
    "properties": {
      "route_id": {
        "$ref": "#/components/schemas/Id"
      },
      "route_name": {
        "type": "string",
        "maxLength": 100
      },
      "start_depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "end_depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "distance_km": {
        "$ref": "#/components/schemas/Quantity"
      },
      "route_status": {
        "type": "string",
        "maxLength": 20,
        "enum": [
          "正常",
          "临时封闭",
          "废弃"
        ]
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    }
  },
  "GisOverview": {
    "type": "object",
    "properties": {
      "data_mode": {
        "type": "string",
        "enum": [
          "demo",
          "mysql"
        ]
      },
      "coordinate_system": {
        "type": "string",
        "enum": [
          "WGS84"
        ]
      },
      "generated_at": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "summary": {
        "type": "object",
        "properties": {
          "depot_count": {
            "type": "integer"
          },
          "stock_quantity": {
            "$ref": "#/components/schemas/Quantity"
          },
          "available_quantity": {
            "$ref": "#/components/schemas/Quantity"
          },
          "vehicle_count": {
            "type": "integer"
          },
          "route_count": {
            "type": "integer"
          }
        }
      },
      "depots": {
        "type": "array",
        "items": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Depot"
            },
            {
              "type": "object",
              "properties": {
                "coordinate_valid": {
                  "type": "boolean"
                },
                "stock_quantity": {
                  "$ref": "#/components/schemas/Quantity"
                },
                "available_quantity": {
                  "$ref": "#/components/schemas/Quantity"
                },
                "inventory": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/Inventory"
                  }
                },
                "latest_iot": {
                  "$ref": "#/components/schemas/Iot",
                  "nullable": true
                },
                "latest_weather": {
                  "$ref": "#/components/schemas/Weather",
                  "nullable": true
                },
                "inventory_message": {
                  "type": "string",
                  "nullable": true
                }
              }
            }
          ]
        }
      },
      "vehicles": {
        "type": "array",
        "items": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Vehicle"
            },
            {
              "type": "object",
              "properties": {
                "latest_location": {
                  "$ref": "#/components/schemas/Location",
                  "nullable": true
                },
                "is_stale": {
                  "type": "boolean"
                },
                "coordinate_valid": {
                  "type": "boolean"
                },
                "location_message": {
                  "type": "string"
                }
              }
            }
          ]
        }
      },
      "routes": {
        "type": "array",
        "items": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Route"
            },
            {
              "type": "object",
              "properties": {
                "geometry_type": {
                  "type": "string",
                  "enum": [
                    "schematic"
                  ]
                },
                "coordinates": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "minItems": 2,
                    "maxItems": 2,
                    "items": {
                      "type": "number"
                    }
                  }
                }
              }
            }
          ]
        }
      },
      "warnings": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "depot_id": {
              "$ref": "#/components/schemas/Id"
            },
            "message": {
              "type": "string"
            }
          }
        }
      },
      "notes": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    }
  },
  "LoginResult": {
    "type": "object",
    "properties": {
      "token": {
        "type": "string"
      },
      "expires_in": {
        "type": "integer"
      },
      "user": {
        "$ref": "#/components/schemas/User"
      },
      "data_mode": {
        "type": "string",
        "enum": [
          "demo",
          "mysql"
        ]
      }
    }
  },
  "Health": {
    "type": "object",
    "properties": {
      "status": {
        "type": "string"
      },
      "data_mode": {
        "type": "string"
      },
      "database": {
        "type": "string"
      },
      "time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "api_contract_version": {
        "type": "string",
        "description": "前端启动所需接口版本",
        "enum": [
          "1.0"
        ]
      }
    }
  },
  "PermissionResult": {
    "type": "object",
    "properties": {
      "role": {
        "type": "string"
      },
      "permissions": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    }
  }
};
export const apiDefinitions = [
  {
    "method": "get",
    "path": "/health",
    "permission": null,
    "owner": "1号",
    "summary": "健康检查",
    "state": "implemented",
    "response": "Health"
  },
  {
    "method": "post",
    "path": "/auth/login",
    "permission": null,
    "owner": "1号",
    "summary": "登录",
    "state": "implemented",
    "body": "Login",
    "response": "LoginResult"
  },
  {
    "method": "get",
    "path": "/auth/me",
    "permission": "contract:read",
    "owner": "1号",
    "summary": "当前用户和权限",
    "state": "implemented",
    "response": "User"
  },
  {
    "method": "post",
    "path": "/auth/logout",
    "permission": "contract:read",
    "owner": "1号",
    "summary": "退出",
    "state": "implemented"
  },
  {
    "method": "get",
    "path": "/meta/permissions",
    "permission": "contract:read",
    "owner": "1号",
    "summary": "当前角色和权限",
    "state": "implemented",
    "response": "PermissionResult"
  },
  {
    "method": "get",
    "path": "/openapi.json",
    "permission": "contract:read",
    "owner": "1号",
    "summary": "机器可读接口约定",
    "state": "implemented"
  },
  {
    "method": "get",
    "path": "/gis/overview",
    "permission": "gis:read",
    "owner": "1号",
    "summary": "GIS聚合",
    "state": "implemented",
    "query": {
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{2,6}$"
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "维护中",
          "停用",
          "全部"
        ]
      }
    },
    "response": "GisOverview"
  },
  {
    "method": "get",
    "path": "/depots",
    "permission": "data:read",
    "owner": "2号",
    "summary": "查询depots",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{6}$"
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "维护中",
          "停用"
        ]
      }
    },
    "response": "Depot",
    "list": true
  },
  {
    "method": "get",
    "path": "/depots/{id}",
    "permission": "data:read",
    "owner": "2号",
    "summary": "查询单条depots",
    "state": "readonly",
    "response": "Depot"
  },
  {
    "method": "post",
    "path": "/depots",
    "permission": "master:write",
    "owner": "2号",
    "summary": "新增depots",
    "state": "implemented",
    "body": "DepotWrite",
    "response": "Depot"
  },
  {
    "method": "put",
    "path": "/depots/{id}",
    "permission": "master:write",
    "owner": "2号",
    "summary": "修改depots",
    "state": "implemented",
    "body": "DepotWrite",
    "response": "Depot"
  },
  {
    "method": "delete",
    "path": "/depots/{id}",
    "permission": "master:write",
    "owner": "2号",
    "summary": "删除depots",
    "state": "implemented",
    "response": "Depot"
  },
  {
    "method": "get",
    "path": "/materials",
    "permission": "data:read",
    "owner": "2号",
    "summary": "查询materials",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "grain_type": {
        "type": "string",
        "maxLength": 50
      }
    },
    "response": "Material",
    "list": true
  },
  {
    "method": "get",
    "path": "/materials/{id}",
    "permission": "data:read",
    "owner": "2号",
    "summary": "查询单条materials",
    "state": "readonly",
    "response": "Material"
  },
  {
    "method": "post",
    "path": "/materials",
    "permission": "master:write",
    "owner": "2号",
    "summary": "新增materials",
    "state": "implemented",
    "body": "MaterialWrite",
    "response": "Material"
  },
  {
    "method": "put",
    "path": "/materials/{id}",
    "permission": "master:write",
    "owner": "2号",
    "summary": "修改materials",
    "state": "implemented",
    "body": "MaterialWrite",
    "response": "Material"
  },
  {
    "method": "delete",
    "path": "/materials/{id}",
    "permission": "master:write",
    "owner": "2号",
    "summary": "删除materials",
    "state": "implemented",
    "response": "Material"
  },
  {
    "method": "get",
    "path": "/inventories",
    "permission": "data:read",
    "owner": "2号",
    "summary": "查询inventories",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "response": "Inventory",
    "list": true
  },
  {
    "method": "get",
    "path": "/inventories/{id}",
    "permission": "data:read",
    "owner": "2号",
    "summary": "查询单条inventories",
    "state": "readonly",
    "response": "Inventory"
  },
  {
    "method": "post",
    "path": "/inventories",
    "permission": "inventory:initialize",
    "owner": "2号",
    "summary": "新增inventories",
    "state": "implemented",
    "body": "InventoryCreate",
    "response": "Inventory"
  },
  {
    "method": "get",
    "path": "/vehicles",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询vehicles",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "status": {
        "type": "string",
        "enum": [
          "空闲",
          "运输中",
          "已到达",
          "停用"
        ]
      }
    },
    "response": "Vehicle",
    "list": true
  },
  {
    "method": "get",
    "path": "/vehicles/{id}",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询单条vehicles",
    "state": "readonly",
    "response": "Vehicle"
  },
  {
    "method": "post",
    "path": "/vehicles",
    "permission": "logistics:write",
    "owner": "3号",
    "summary": "新增vehicles",
    "state": "implemented",
    "body": "VehicleWrite",
    "response": "Vehicle"
  },
  {
    "method": "put",
    "path": "/vehicles/{id}",
    "permission": "logistics:write",
    "owner": "3号",
    "summary": "修改vehicles",
    "state": "implemented",
    "body": "VehicleWrite",
    "response": "Vehicle"
  },
  {
    "method": "delete",
    "path": "/vehicles/{id}",
    "permission": "logistics:write",
    "owner": "3号",
    "summary": "删除vehicles",
    "state": "implemented",
    "response": "Vehicle"
  },
  {
    "method": "get",
    "path": "/routes",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询routes",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "start_depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "end_depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "route_status": {
        "type": "string",
        "enum": [
          "正常",
          "临时封闭",
          "废弃"
        ]
      }
    },
    "response": "Route",
    "list": true
  },
  {
    "method": "get",
    "path": "/routes/{id}",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询单条routes",
    "state": "readonly",
    "response": "Route"
  },
  {
    "method": "post",
    "path": "/routes",
    "permission": "logistics:write",
    "owner": "3号",
    "summary": "新增routes",
    "state": "implemented",
    "body": "RouteWrite",
    "response": "Route"
  },
  {
    "method": "put",
    "path": "/routes/{id}",
    "permission": "logistics:write",
    "owner": "3号",
    "summary": "修改routes",
    "state": "implemented",
    "body": "RouteWrite",
    "response": "Route"
  },
  {
    "method": "delete",
    "path": "/routes/{id}",
    "permission": "logistics:write",
    "owner": "3号",
    "summary": "删除routes",
    "state": "implemented",
    "response": "Route"
  },
  {
    "method": "get",
    "path": "/collections/iot",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询采集记录",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "device_code": {
        "type": "string",
        "maxLength": 50
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    },
    "response": "Iot",
    "list": true
  },
  {
    "method": "get",
    "path": "/collections/iot/{id}",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询单条采集记录",
    "state": "readonly",
    "response": "Iot"
  },
  {
    "method": "post",
    "path": "/collections/iot",
    "permission": "collection:create",
    "owner": "3号",
    "summary": "新增采集记录",
    "state": "implemented",
    "body": "IotWrite"
  },
  {
    "method": "get",
    "path": "/collections/weather",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询采集记录",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "area_code": {
        "type": "string",
        "pattern": "^[0-9]{6}$"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    },
    "response": "Weather",
    "list": true
  },
  {
    "method": "get",
    "path": "/collections/weather/{id}",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询单条采集记录",
    "state": "readonly",
    "response": "Weather"
  },
  {
    "method": "post",
    "path": "/collections/weather",
    "permission": "collection:create",
    "owner": "3号",
    "summary": "新增采集记录",
    "state": "implemented",
    "body": "WeatherWrite"
  },
  {
    "method": "get",
    "path": "/collections/locations",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询采集记录",
    "state": "readonly",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "vehicle_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      }
    },
    "response": "Location",
    "list": true
  },
  {
    "method": "get",
    "path": "/collections/locations/{id}",
    "permission": "data:read",
    "owner": "3号",
    "summary": "查询单条采集记录",
    "state": "readonly",
    "response": "Location"
  },
  {
    "method": "post",
    "path": "/collections/locations",
    "permission": "collection:create",
    "owner": "3号",
    "summary": "新增采集记录",
    "state": "implemented",
    "body": "LocationWrite"
  },
  {
    "method": "post",
    "path": "/collections/iot/simulate",
    "permission": "collection:create",
    "owner": "3号",
    "summary": "模拟采集",
    "state": "implemented",
    "body": "SimulateIot"
  },
  {
    "method": "get",
    "path": "/users",
    "permission": "user:read",
    "owner": "1号/用户管理接手人",
    "summary": "用户列表",
    "state": "implemented",
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "role": {
        "type": "string",
        "enum": [
          "系统管理员",
          "粮库管理员",
          "调度员"
        ]
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "停用"
        ]
      }
    },
    "response": "User",
    "list": true
  },
  {
    "method": "get",
    "path": "/users/{id}",
    "permission": "user:read",
    "owner": "1号/用户管理接手人",
    "summary": "用户详情",
    "state": "implemented",
    "response": "User"
  },
  {
    "method": "post",
    "path": "/users",
    "permission": "user:write",
    "owner": "1号/用户管理接手人",
    "summary": "新增用户",
    "state": "implemented",
    "body": "UserCreate"
  },
  {
    "method": "put",
    "path": "/users/{id}",
    "permission": "user:write",
    "owner": "1号/用户管理接手人",
    "summary": "修改用户或停用",
    "state": "implemented",
    "body": "UserUpdate"
  },
  {
    "method": "get",
    "path": "/stock-flows",
    "permission": "stock-flow:read",
    "owner": "2号",
    "summary": "出入库流水",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "flow_type": {
        "type": "string",
        "enum": [
          "in",
          "out"
        ]
      }
    },
    "response": "StockFlow",
    "list": true
  },
  {
    "method": "get",
    "path": "/stock-flows/{id}",
    "permission": "stock-flow:read",
    "owner": "2号",
    "summary": "流水详情",
    "state": "implemented",
    "extension": true,
    "response": "StockFlow"
  },
  {
    "method": "post",
    "path": "/stock-flows",
    "permission": "stock-flow:create",
    "owner": "2号",
    "summary": "出入库登记",
    "state": "implemented",
    "extension": true,
    "body": "StockFlowCreate",
    "response": "StockFlow"
  },
  {
    "method": "get",
    "path": "/inventory-thresholds",
    "permission": "threshold:read",
    "owner": "2号",
    "summary": "库存阈值查询",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "response": "InventoryThreshold",
    "list": true
  },
  {
    "method": "put",
    "path": "/inventory-thresholds/{inventory_id}",
    "permission": "threshold:write",
    "owner": "2号",
    "summary": "设置最低库存阈值",
    "state": "implemented",
    "extension": true,
    "body": "InventoryThresholdWrite",
    "response": "InventoryThreshold"
  },
  {
    "method": "get",
    "path": "/monitoring/thresholds",
    "permission": "threshold:read",
    "owner": "3号",
    "summary": "温湿度阈值查询",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "response": "EnvironmentThreshold",
    "list": true
  },
  {
    "method": "put",
    "path": "/monitoring/thresholds/{depot_id}",
    "permission": "threshold:write",
    "owner": "3号",
    "summary": "设置温湿度阈值",
    "state": "implemented",
    "extension": true,
    "body": "EnvironmentThresholdWrite",
    "response": "EnvironmentThreshold"
  },
  {
    "method": "get",
    "path": "/monitoring/latest",
    "permission": "monitoring:read",
    "owner": "3号",
    "summary": "最新温湿度与超限状态",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "response": "MonitoringLatest",
    "list": true
  },
  {
    "method": "get",
    "path": "/alarms",
    "permission": "alarm:read",
    "owner": "3号（复用2号库存告警）",
    "summary": "告警列表",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "kind": {
        "type": "string",
        "enum": [
          "stock",
          "temperature",
          "humidity"
        ]
      },
      "status": {
        "type": "string",
        "enum": [
          "active",
          "recovered"
        ]
      }
    },
    "response": "Alarm",
    "list": true
  },
  {
    "method": "get",
    "path": "/alarms/{id}",
    "permission": "alarm:read",
    "owner": "3号",
    "summary": "告警详情",
    "state": "implemented",
    "extension": true,
    "response": "Alarm"
  },
  {
    "method": "get",
    "path": "/reports/inventory",
    "permission": "report:read",
    "owner": "6号",
    "summary": "统计报表",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "response": "InventoryReport"
  },
  {
    "method": "get",
    "path": "/reports/inventory/export",
    "permission": "report:export",
    "owner": "6号",
    "summary": "导出UTF-8 BOM CSV",
    "state": "implemented",
    "extension": true,
    "query": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "csv": true
  },
  {
    "method": "get",
    "path": "/reports/stock-flows",
    "permission": "report:read",
    "owner": "6号",
    "summary": "统计报表",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "flow_type": {
        "type": "string",
        "enum": [
          "in",
          "out"
        ]
      }
    },
    "response": "FlowReport"
  },
  {
    "method": "get",
    "path": "/reports/stock-flows/export",
    "permission": "report:export",
    "owner": "6号",
    "summary": "导出UTF-8 BOM CSV",
    "state": "implemented",
    "extension": true,
    "query": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "flow_type": {
        "type": "string",
        "enum": [
          "in",
          "out"
        ]
      }
    },
    "csv": true
  },
  {
    "method": "get",
    "path": "/reports/alarms",
    "permission": "report:read",
    "owner": "6号",
    "summary": "统计报表",
    "state": "implemented",
    "extension": true,
    "query": {
      "page": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000000,
        "default": 1
      },
      "page_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 20
      },
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "kind": {
        "type": "string",
        "enum": [
          "stock",
          "temperature",
          "humidity"
        ]
      },
      "status": {
        "type": "string",
        "enum": [
          "active",
          "recovered"
        ]
      }
    },
    "response": "AlarmReport"
  },
  {
    "method": "get",
    "path": "/reports/alarms/export",
    "permission": "report:export",
    "owner": "6号",
    "summary": "导出UTF-8 BOM CSV",
    "state": "implemented",
    "extension": true,
    "query": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "end_time": {
        "$ref": "#/components/schemas/Timestamp"
      },
      "kind": {
        "type": "string",
        "enum": [
          "stock",
          "temperature",
          "humidity"
        ]
      },
      "status": {
        "type": "string",
        "enum": [
          "active",
          "recovered"
        ]
      }
    },
    "csv": true
  }
];

// 公共自助注册：身份固定，不能提交管理员角色。
schemas.Register = {"type":"object","additionalProperties":false,"properties":{"username":{"type":"string","pattern":"^[A-Za-z0-9_-]{3,50}$"},"real_name":{"type":"string","minLength":1,"maxLength":50},"phone":{"type":"string","maxLength":30},"password":{"type":"string","minLength":8,"maxLength":128,"pattern":"^(?=.*[A-Za-z])(?=.*[0-9]).+$"},"confirm_password":{"type":"string","minLength":8,"maxLength":128}},"required":["username","real_name","password","confirm_password"]};
apiDefinitions.push({"method":"post","path":"/auth/register","permission":null,"owner":"1号","summary":"注册普通只读账号（调度员）","state":"implemented","body":"Register"});
