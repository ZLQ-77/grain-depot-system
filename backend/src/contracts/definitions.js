import {addGpsContracts} from './gps.js';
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
          "调度员",
          "企业管理员"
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
          "调度员",
          "企业管理员"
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
            "$ref": "#/components/schemas/Quantity",
            "description": "在库量：SUM(t_grain_inventory.stock_quantity)，不含在途"
          },
          "in_transit_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "在途量：复用 GET /api/transfers?depot_id= 的 summary.in_transit_quantity"
          },
          "total_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "在库量 + 在途量"
          },
          "total_label": {
            "type": "string",
            "enum": ["企业总库存", "当前范围库存"],
            "description": "全企业范围为「企业总库存」，按粮库/仓房/品种筛选后为「当前范围库存」"
          },
          "in_transit_scope": {
            "type": "string",
            "description": "在途量口径说明：单库为调出或调入相关，品种为所选品种，全量为全部在途调拨"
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
            "$ref": "#/components/schemas/Quantity",
            "description": "仅对外采购入库；TRF-*-IN 与 STK-*-ADJ 不计入"
          },
          "out_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "仅对外销售出库；TRF-*-OUT 与 STK-*-ADJ 不计入"
          },
          "net_quantity": {
            "type": "number",
            "description": "in_quantity - out_quantity，仅企业对外净变动"
          },
          "transfer_in_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "TRF-*-IN 内部调拨收货量"
          },
          "transfer_out_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "TRF-*-OUT 内部调拨发运量"
          },
          "adjust_in_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "STK-*-ADJ 且 flow_type=in 的盘盈量"
          },
          "adjust_out_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "STK-*-ADJ 且 flow_type=out 的盘亏量"
          },
          "internal_in_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "内部调拨收货 + 盘盈，单独列示，不并入 in_quantity"
          },
          "internal_out_quantity": {
            "$ref": "#/components/schemas/Quantity",
            "description": "内部调拨发运 + 盘亏，单独列示，不并入 out_quantity"
          },
          "flow_count": {
            "type": "integer"
          }
        }
      },
      "items": {
        "type": "array",
        "items": {
          "allOf": [
            { "$ref": "#/components/schemas/StockFlow" },
            {
              "type": "object",
              "properties": {
                "business_category": {
                  "type": "string",
                  "enum": ["对外入库", "对外出库", "内部调拨出库", "内部调拨入库", "盘盈调整", "盘亏调整", "其他"],
                  "description": "按 t_business_flow_ref 登记的 request_id 识别的业务类别"
                }
              }
            }
          ]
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
          "调度员",
          "企业管理员"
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
      "warehouse_id": {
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
    "summary": "导出在库明细UTF-8 BOM CSV",
    "state": "implemented",
    "extension": true,
    "query": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "warehouse_id": {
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
    "path": "/reports/in-transit/export",
    "permission": "report:export",
    "owner": "6号",
    "summary": "导出在途调拨明细CSV",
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

// 002基础工程：已实现与待成员接手接口明确区分，不将脚手架伪装成功。
Object.assign(schemas,{
  "WarehouseCreate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "warehouse_code": {
        "type": "string",
        "minLength": 1,
        "maxLength": 40
      },
      "warehouse_name": {
        "type": "string",
        "minLength": 1,
        "maxLength": 100
      },
      "total_capacity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "维护中",
          "停用"
        ]
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "depot_id",
      "warehouse_code",
      "warehouse_name",
      "total_capacity"
    ]
  },
  "WarehouseUpdate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "warehouse_code": {
        "type": "string",
        "minLength": 1,
        "maxLength": 40
      },
      "warehouse_name": {
        "type": "string",
        "minLength": 1,
        "maxLength": 100
      },
      "total_capacity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "维护中",
          "停用"
        ]
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "warehouse_code",
      "warehouse_name",
      "total_capacity"
    ]
  },
  "DepotAccessWrite": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "required": [
      "depot_id"
    ]
  },
  "BackupRestore": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "password": {
        "type": "string",
        "minLength": 1,
        "maxLength": 256
      },
      "confirm_database": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64
      }
    },
    "required": [
      "password",
      "confirm_database"
    ]
  },
  "BackupId": {
    "type": "string",
    "pattern": "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$"
  },
  "StocktakeCreate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "inventory_id": {
        "$ref": "#/components/schemas/Id"
      },
      "actual_quantity": {
        "$ref": "#/components/schemas/Quantity"
      },
      "reason": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "request_id": {
        "$ref": "#/components/schemas/RequestId"
      }
    },
    "required": [
      "inventory_id",
      "actual_quantity",
      "reason",
      "request_id"
    ]
  },
  "TransferCreate": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "source_inventory_id": {
        "$ref": "#/components/schemas/Id"
      },
      "target_warehouse_id": {
        "$ref": "#/components/schemas/Id"
      },
      "quantity": {
        "$ref": "#/components/schemas/PositiveQuantity"
      },
      "request_id": {
        "$ref": "#/components/schemas/RequestId"
      },
      "remark": {
        "type": "string",
        "maxLength": 200
      }
    },
    "required": [
      "source_inventory_id",
      "target_warehouse_id",
      "quantity",
      "request_id"
    ]
  },
  "StocktakeCancel": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "reason": {
        "type": "string",
        "maxLength": 200
      }
    }
  },
  "TransferCancel": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "reason": {
        "type": "string",
        "maxLength": 200
      }
    }
  }
});
apiDefinitions.push(...[
  {
    "method": "get",
    "path": "/system/foundation",
    "permission": "contract:read",
    "summary": "企业、三点位和升级状态",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "get",
    "path": "/warehouses",
    "permission": "data:read",
    "summary": "仓房列表（仓管按所属粮库隔离）",
    "owner": "1号",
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
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "keyword": {
        "type": "string",
        "maxLength": 100
      },
      "status": {
        "type": "string",
        "enum": [
          "正常",
          "维护中",
          "停用"
        ]
      }
    }
  },
  {
    "method": "get",
    "path": "/warehouses/{id}",
    "permission": "data:read",
    "summary": "仓房及分品种库存",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "post",
    "path": "/warehouses",
    "permission": "warehouse:write",
    "summary": "新增仓房",
    "owner": "1号",
    "state": "implemented",
    "body": "WarehouseCreate"
  },
  {
    "method": "put",
    "path": "/warehouses/{id}",
    "permission": "warehouse:write",
    "summary": "修改仓房",
    "owner": "1号",
    "state": "implemented",
    "body": "WarehouseUpdate"
  },
  {
    "method": "delete",
    "path": "/warehouses/{id}",
    "permission": "warehouse:write",
    "summary": "删除无关联仓房",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "get",
    "path": "/users/{id}/depot-access",
    "permission": "user:read",
    "summary": "查询仓管所属粮库",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "put",
    "path": "/users/{id}/depot-access",
    "permission": "user:write",
    "summary": "分配仓管所属粮库",
    "owner": "1号",
    "state": "implemented",
    "body": "DepotAccessWrite"
  },
  {
    "method": "get",
    "path": "/system/backups",
    "permission": "backup:read",
    "summary": "备份列表",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "post",
    "path": "/system/backups",
    "permission": "backup:create",
    "summary": "创建完整数据库备份",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "get",
    "path": "/system/operations",
    "permission": "backup:read",
    "summary": "备份还原操作记录（最近100条）",
    "owner": "1号",
    "state": "implemented"
  },
  {
    "method": "get",
    "path": "/system/backups/{backup_id}/download",
    "permission": "backup:read",
    "summary": "下载备份（含敏感账号哈希，仅管理员）",
    "owner": "1号",
    "state": "implemented",
    "pathParams": {
      "backup_id": {
        "$ref": "#/components/schemas/BackupId"
      }
    }
  },
  {
    "method": "post",
    "path": "/system/backups/{backup_id}/restore",
    "permission": "backup:restore",
    "summary": "还原备份，完成后所有会话失效",
    "owner": "1号",
    "state": "implemented",
    "body": "BackupRestore",
    "pathParams": {
      "backup_id": {
        "$ref": "#/components/schemas/BackupId"
      }
    }
  },
  {
    "method": "get",
    "path": "/stocktakes",
    "permission": "stocktake:read",
    "summary": "盘存单列表",
    "owner": "2号",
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
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "status": {
        "type": "string",
        "enum": [
          "draft",
          "confirmed",
          "cancelled"
        ]
      },
      "warehouse_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "type": "string",
        "format": "date-time"
      },
      "end_time": {
        "type": "string",
        "format": "date-time"
      },
      "keyword": {
        "type": "string",
        "maxLength": 50
      }
    },
    "extension": true
  },
  {
    "method": "post",
    "path": "/stocktakes",
    "permission": "stocktake:create",
    "summary": "创建盘存单",
    "owner": "2号",
    "state": "implemented",
    "body": "StocktakeCreate",
    "extension": true
  },
  {
    "method": "post",
    "path": "/stocktakes/{id}/confirm",
    "permission": "stocktake:confirm",
    "summary": "确认盘存并调整库存",
    "owner": "2号",
    "state": "implemented",
    "extension": true
  },
  {
    "method": "post",
    "path": "/stocktakes/{id}/cancel",
    "permission": "stocktake:create",
    "summary": "作废草稿盘存单（不动库存）",
    "owner": "2号",
    "state": "implemented",
    "body": "StocktakeCancel",
    "bodyOptional": true,
    "extension": true
  },
  {
    "method": "get",
    "path": "/transfers",
    "permission": "transfer:read",
    "summary": "调拨单列表（仓管只见本库相关单据）",
    "owner": "2号",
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
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "direction": {
        "type": "string",
        "enum": [
          "in",
          "out"
        ]
      },
      "status": {
        "type": "string",
        "enum": [
          "draft",
          "in_transit",
          "received",
          "cancelled"
        ]
      },
      "source_warehouse_id": {
        "$ref": "#/components/schemas/Id"
      },
      "target_warehouse_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      },
      "start_time": {
        "type": "string",
        "format": "date-time"
      },
      "end_time": {
        "type": "string",
        "format": "date-time"
      },
      "keyword": {
        "type": "string",
        "maxLength": 50
      }
    },
    "extension": true
  },
  {
    "method": "post",
    "path": "/transfers",
    "permission": "transfer:create",
    "summary": "创建仓间或跨库调拨",
    "owner": "2号",
    "state": "implemented",
    "body": "TransferCreate",
    "extension": true
  },
  {
    "method": "post",
    "path": "/transfers/{id}/dispatch",
    "permission": "transfer:dispatch",
    "summary": "确认调出并形成在途库存",
    "owner": "2号",
    "state": "implemented",
    "extension": true
  },
  {
    "method": "post",
    "path": "/transfers/{id}/receive",
    "permission": "transfer:receive",
    "summary": "目标粮库确认收货",
    "owner": "2号",
    "state": "implemented",
    "extension": true
  },
  {
    "method": "post",
    "path": "/transfers/{id}/cancel",
    "permission": "transfer:create",
    "summary": "仅取消草稿调拨单",
    "owner": "2号",
    "state": "implemented",
    "body": "TransferCancel",
    "bodyOptional": true,
    "extension": true
  },
  {
    "method": "get",
    "path": "/external/weather",
    "permission": "monitoring:read",
    "summary": "三点位实时天气",
    "owner": "3号",
    "state": "implemented",
    "query": {
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "extension": true
  },
  {
    "method": "get",
    "path": "/external/traffic",
    "permission": "gis:read",
    "summary": "运输路线实时路况",
    "owner": "3号",
    "state": "implemented",
    "query": {
      "route_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "extension": true
  },
  {
    "method": "get",
    "path": "/market/prices",
    "permission": "report:read",
    "summary": "粮油价格与来源",
    "owner": "3号",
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
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      },
      "material_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "extension": true
  },
  {
    "method": "post",
    "path": "/market/prices",
    "permission": "master:write",
    "summary": "管理员录入公开市场参考价（待审核，保存原文出处）",
    "owner": "3号",
    "state": "implemented",
    "extension": true
  },
  {
    "method": "put",
    "path": "/market/prices/{id}/audit",
    "permission": "master:write",
    "summary": "管理员审核公开报价，通过后按同序列上一有效报价计算涨跌幅",
    "owner": "3号",
    "state": "implemented",
    "extension": true
  },
  {
    "method": "get",
    "path": "/risks",
    "permission": "alarm:read",
    "summary": "天气路况价格统一风险列表",
    "owner": "3号",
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
      "depot_id": {
        "$ref": "#/components/schemas/Id"
      }
    },
    "extension": true
  },
  {
    "method": "get",
    "path": "/warehouses/{id}/monitoring",
    "permission": "monitoring:read",
    "summary": "仓房粮情与温湿度阈值",
    "owner": "3号",
    "state": "implemented",
    "extension": true
  }
]);
schemas.User.properties.depot_id={...schemas.Id,nullable:true};
schemas.InventoryCreate.properties.warehouse_id={...schemas.Id,description:'002升级后支持显式仓房；旧页面省略时使用该粮库默认仓'};
for(const name of ['Inventory','StockFlow'])if(schemas[name])schemas[name].properties.warehouse_id={...schemas.Id,nullable:true};
for (const key of ['source_depot_id','target_depot_id']) schemas.TransferCreate.properties[key]={$ref:'#/components/schemas/Id'};
for (const name of ['WarehouseCreate','WarehouseUpdate']) schemas[name].properties.status.enum.push('停止入库');
apiDefinitions.find(endpoint=>endpoint.method==='get'&&endpoint.path==='/warehouses').query.status.enum.push('停止入库');
for (const endpoint of apiDefinitions.filter(entry=>['/stock-flows','/reports/stock-flows','/reports/stock-flows/export'].includes(entry.path)&&entry.method==='get'))
  endpoint.query.time_basis={type:'string',enum:['business','effective'],description:'日期筛选依据：默认业务发生时间；effective 为库存生效时间'};


schemas.RequestId={type:'string',minLength:8,maxLength:64,pattern:'^[A-Za-z0-9_-]{8,64}$'};

schemas.DispatchAccessWrite={type:'object',additionalProperties:false,properties:{enabled:{type:'boolean'}},required:['enabled']};
apiDefinitions.push({method:'put',path:'/users/{id}/dispatch-access',permission:'user:write',owner:'1号',summary:'开通或收回调度员办理调拨的权限',state:'implemented',body:'DispatchAccessWrite'});
schemas.User.properties.dispatch_enabled={type:'boolean',nullable:true};

apiDefinitions.find(e=>e.method==='get'&&e.path==='/inventories').query.warehouse_id=schemas.Id;

// 仓房粮情接口交给3号，明确不复用旧的粮库级阈值键。
const legacyIot=schemas[apiDefinitions.find(e=>e.method==='post'&&e.path==='/collections/iot').body];
schemas.WarehouseIotCreate={...legacyIot,properties:Object.fromEntries(Object.entries(legacyIot.properties).filter(([k])=>k!=='depot_id')),required:(legacyIot.required||[]).filter(k=>k!=='depot_id')};
apiDefinitions.push(
{method:'get',path:'/warehouses/{id}/thresholds',permission:'monitoring:read',owner:'3号',summary:'仓房温湿度阈值',state:'implemented',extension:true},
{method:'put',path:'/warehouses/{id}/thresholds',permission:'environment-threshold:write',owner:'3号',summary:'设置本库仓房温湿度阈值',state:'implemented',extension:true,body:'WarehouseThresholdWrite'},
{method:'post',path:'/warehouses/{id}/iot',permission:'collection:create',owner:'3号',summary:'录入仓房粮情',state:'implemented',extension:true,body:'WarehouseIotCreate'},
{method:'get',path:'/stocktakes/{id}',permission:'stocktake:read',owner:'2号',summary:'盘存单详情',state:'implemented',extension:true},
{method:'get',path:'/transfers/{id}',permission:'transfer:read',owner:'2号',summary:'调拨单详情',state:'implemented',extension:true});

schemas.Warehouse={type:'object',properties:{
 warehouse_id:{...schemas.Id},depot_id:{...schemas.Id},warehouse_code:{type:'string'},warehouse_name:{type:'string'},
 total_capacity:{type:'number'},status:{type:'string',enum:['正常','维护中','停止入库','停用']},remark:{type:'string',nullable:true},
 stock_quantity:{type:'number'},monitoring_state:{type:'string',enum:['ready','not_ready','not_required']},monitoring_reasons:{type:'array',items:{type:'string'}},
 update_time:{$ref:'#/components/schemas/Timestamp'},inventory:{type:'array',items:{$ref:'#/components/schemas/'+apiDefinitions.find(e=>e.path==='/inventories'&&e.method==='get').response}}
},required:['warehouse_id','depot_id','warehouse_code','warehouse_name','total_capacity','status','update_time']};
schemas.WarehouseThresholdWrite={...schemas.EnvironmentThresholdWrite,properties:{...schemas.EnvironmentThresholdWrite.properties,
  reason:{type:'string',minLength:1,maxLength:200}},required:[...schemas.EnvironmentThresholdWrite.required,'reason']};
apiDefinitions.find(endpoint=>endpoint.method==='put'&&endpoint.path==='/monitoring/thresholds/{depot_id}').permission='environment-threshold:write';
schemas.BackupMetadata={type:'object',properties:{backup_id:schemas.BackupId,created_at:{$ref:'#/components/schemas/Timestamp'},database:{type:'string'},reason:{type:'string',enum:['manual','before_restore']},sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},bytes:{type:'integer'},table_count:{type:'integer'},row_count:{type:'integer'}},required:['backup_id','created_at','database','reason','sha256','bytes','table_count','row_count']};
schemas.BackupList={type:'object',properties:{items:{type:'array',items:{$ref:'#/components/schemas/BackupMetadata'}}},required:['items']};
schemas.BackupRestoreResult={type:'object',properties:{restored:{type:'boolean'},backup_id:schemas.BackupId,before_restore_id:schemas.BackupId,relogin_required:{type:'boolean'},audit_warning:{type:'string'}},required:['restored','backup_id','before_restore_id','relogin_required']};
schemas.DatabaseBackupFile={type:'object',properties:{format:{type:'string',enum:['grain-shield-backup-v1']},id:schemas.BackupId,payload:{type:'object'},sha256:{type:'string'}},required:['format','id','payload','sha256']};
for(const endpoint of apiDefinitions){
 if(endpoint.path==='/warehouses'&&endpoint.method==='get'){endpoint.response='Warehouse';endpoint.list=true;}
 if(endpoint.path==='/warehouses/{id}'&&endpoint.method==='get'||endpoint.path==='/warehouses'&&endpoint.method==='post'||endpoint.path==='/warehouses/{id}'&&endpoint.method==='put')endpoint.response='Warehouse';
 if(endpoint.path==='/system/backups')endpoint.response=endpoint.method==='get'?'BackupList':'BackupMetadata';
 if(endpoint.path==='/system/backups/{backup_id}/restore')endpoint.response='BackupRestoreResult';
 if(endpoint.path==='/system/backups/{backup_id}/download'){endpoint.rawJson=true;endpoint.response='DatabaseBackupFile';}
}

// 整合契约：公共页面直接依据这些字段判定能否启用。
const nullableText={type:'string',nullable:true};
schemas.ExternalObservation={type:'object',properties:{depot_id:schemas.Id,route_id:schemas.Id,condition:{type:'string'},source:{type:'string'},observed_at:nullableText,status:{type:'string'},available:{type:'boolean'},stale:{type:'boolean'},error_message:nullableText,temperature:{type:'number',nullable:true},humidity:{type:'number',nullable:true},distance_km:{type:'number',nullable:true},duration_min:{type:'number',nullable:true},navigation_note:{type:'string'}}};
schemas.WarehouseMonitoring={type:'object',properties:{warehouse_id:schemas.Id,depot_id:schemas.Id,latest_iot:{type:'object',nullable:true,properties:{iot_id:schemas.Id,temperature:{type:'number'},humidity:{type:'number'},collect_time:{$ref:'#/components/schemas/Timestamp'},data_status:{type:'string'}}},threshold:{type:'object',nullable:true},temperature_status:{type:'string'},humidity_status:{type:'string'},is_stale:{type:'boolean'},active_alarms:{type:'array',items:{$ref:'#/components/schemas/Alarm'}}}};
for (const key of ['stock_quantity','monitoring_state','monitoring_reasons']) schemas.WarehouseMonitoring.properties[key]=schemas.Warehouse.properties[key];
schemas.WarehouseMonitoring.properties.sample_timeout_hours={type:'number'};
schemas.MarketPrice={type:'object',properties:Object.fromEntries(['price_id','depot_id','material_id','material_name','grain_type','grade','price_type','region','price_nature','source','source_url','observed_at','quote_date','status','audit_status','benchmark','unit','baseline_time','change_display'].map(k=>[k,nullableText]))};
for(const k of ['price','baseline_price','change_rate'])schemas.MarketPrice.properties[k]={type:'number',nullable:true};
schemas.MarketPrice.properties.freshness={type:'string',enum:['fresh','stale','unknown']};
schemas.PriceAssessment={type:'object',properties:{status:{type:'string',enum:['invalid_quote','stale_quote','no_baseline','stale_baseline','below_threshold','active']},reason:{type:'string'},threshold:{type:'number'},severity:{type:'string',enum:['medium','high']}}};
schemas.MarketOverview={type:'object',properties:{as_of:{$ref:'#/components/schemas/Timestamp'},threshold:{type:'number'},data_mode:{type:'string'},
  totals:{type:'object',properties:Object.fromEntries(['total','active','below_threshold','unassessed'].map(key=>[key,{type:'integer'}]))},
  series:{type:'array',items:{type:'object',properties:{latest:{$ref:'#/components/schemas/MarketPrice'},assessment:{$ref:'#/components/schemas/PriceAssessment'},history:{type:'array',maxItems:12,items:{$ref:'#/components/schemas/MarketPrice'}}}}}}};
apiDefinitions.push({method:'get',path:'/market/overview',permission:'report:read',owner:'3号',summary:'已审核粮价行情、同口径趋势与预警判定',state:'implemented',extension:true,response:'MarketOverview',query:{depot_id:{$ref:'#/components/schemas/Id'},material_id:{$ref:'#/components/schemas/Id'}}});
schemas.UnifiedRisk={type:'object',properties:Object.fromEntries(['risk_id','kind','depot_id','warehouse_id','severity','status','triggered_at','updated_at','source','message','advice'].map(k=>[k,nullableText]))};
schemas.QuoteWrite={type:'object',additionalProperties:false,properties:{material_id:schemas.Id,depot_id:{...schemas.Id,nullable:true},price:{type:'number',minimum:0.01,maximum:9999999999.99},grade:{type:'string',minLength:1,maxLength:30},price_type:{type:'string',enum:['现货','期货','收购价','批发价','零售价']},unit:{type:'string',minLength:1,maxLength:20},quote_date:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'},source:{type:'string',minLength:1,maxLength:80},source_url:{type:'string',minLength:8,maxLength:500},region:{type:'string',minLength:1,maxLength:80},remark:{type:'string',maxLength:200}},required:['material_id','price','grade','price_type','unit','quote_date','source','source_url','region']};
schemas.QuoteAudit={type:'object',additionalProperties:false,properties:{action:{type:'string',enum:['approve','reject']}},required:['action']};
for(const e of apiDefinitions){
 if(['/external/weather','/external/traffic'].includes(e.path))e.response='ExternalObservation';
 if(e.path==='/warehouses/{id}/monitoring')e.response='WarehouseMonitoring';
 if(e.path==='/market/prices'){e.response='MarketPrice';if(e.method==='get'){e.list=true;e.query.audit_status={type:'string',enum:['pending','approved','rejected','all']};}else if(e.method==='post')e.body='QuoteWrite';}
 if(e.path==='/market/prices/{id}/audit'){e.body='QuoteAudit';e.response='MarketPrice';}
 if(e.path==='/risks'){e.response='UnifiedRisk';e.list=true;e.query.kind={type:'string',enum:['temperature','humidity','stock','weather','traffic','price']};e.query.status={type:'string',enum:['active','recovered']};}
 if(e.path==='/alarms'&&e.method==='get')e.query.warehouse_id=schemas.Id;
 if(e.path==='/collections/iot'&&e.method==='get')e.query.warehouse_id=schemas.Id;
}
schemas.Alarm.properties.warehouse_id={...schemas.Id,nullable:true};

// 注册审批和风险范围的统一契约。
for(const name of ['UserCreate','UserUpdate'])schemas[name].properties.status.enum=['正常','停用','待审核'];
if(schemas.User.properties?.status)schemas.User.properties.status.enum=['正常','停用','待审核'];
for(const e of apiDefinitions){if(e.path==='/users'&&e.method==='get')e.query.status.enum=['正常','停用','待审核'];if(e.path==='/risks'&&e.method==='get')e.query.refresh={type:'string',enum:['0','1']};}
schemas.UnifiedRisk.properties.scope={type:'string',enum:['national','depot','route']};
schemas.UnifiedRisk.properties.route_id={...schemas.Id,nullable:true};

function includePending(node){if(!node||typeof node!=='object')return;if(node.properties?.status?.enum&&!node.properties.status.enum.includes('待审核'))node.properties.status.enum.push('待审核');for(const item of node.allOf||[])includePending(item);}includePending(schemas.User);

// 岗位申请仅记录意向，不授予实际权限。
schemas.Register.properties.requested_role={type:'string',enum:['粮库管理员','调度员']};
schemas.Register.properties.requested_depot_id=schemas.Id;
schemas.Register.properties.request_note={type:'string',maxLength:200};
schemas.RegistrationReview={type:'object',additionalProperties:false,properties:{action:{type:'string',enum:['approve','reject']},role:{type:'string',enum:['粮库管理员','调度员']},depot_id:schemas.Id,dispatch_enabled:{type:'boolean'},review_note:{type:'string',maxLength:200}},required:['action']};
apiDefinitions.push({method:'post',path:'/users/{id}/review',permission:'user:write',owner:'1号',summary:'审核岗位申请并分配实际权限',state:'implemented',body:'RegistrationReview'});
schemas.User.properties.registration={type:'object',nullable:true,properties:{requested_role:{type:'string'},requested_depot_id:{...schemas.Id,nullable:true},requested_depot_name:{type:'string',nullable:true},request_note:{type:'string',nullable:true},review_status:{type:'string'},review_note:{type:'string',nullable:true}}};
apiDefinitions.find(e=>e.path==='/auth/register').summary='提交岗位注册申请，等待管理员审核';

addGpsContracts(schemas,apiDefinitions);

// 007 车辆归属与当前驻库，登记位置与GPS轨迹分开。
schemas.VehicleWrite.properties.depot_id=schemas.Id;
schemas.VehicleWrite.properties.current_depot_id=schemas.Id;
schemas.VehicleWrite.properties.capacity={$ref:'#/components/schemas/PositiveQuantity'};
for(const e of apiDefinitions)if(e.path==='/vehicles'&&e.method==='get'){e.query.depot_id=schemas.Id;e.query.current_depot_id=schemas.Id;e.query.available_only={type:'string',enum:['1']};e.query.min_capacity={$ref:'#/components/schemas/Quantity'};e.state='implemented';}
Object.assign(schemas.Vehicle.properties||=( {} ),{depot_id:{...schemas.Id,nullable:true},current_depot_id:{...schemas.Id,nullable:true},depot_name:{type:'string',nullable:true},current_depot_name:{type:'string',nullable:true},active_task_id:{...schemas.Id,nullable:true},available_for_assignment:{type:'boolean'}});
