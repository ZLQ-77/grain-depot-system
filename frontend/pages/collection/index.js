export { renderIot as render } from './records.js';

export const pages = [
  { id: 'collection-iot', label: '粮情采集', view: 'data:read', file: '/pages/collection/index.js' },
  // 按老师口径暂时隐藏：气象采集。页面文件保留，取消注释即可恢复。
  // { id: 'collection-weather', label: '气象采集', view: 'data:read', file: '/pages/collection/weather.js' },
  { id: 'collection-locations', label: '车辆定位采集', view: 'data:read', file: '/pages/collection/locations.js' },
  { id: 'collection-monitoring', label: '温湿度监测与阈值', view: 'monitoring:read', file: '/pages/collection/monitoring.js' },
  { id: 'collection-alarms', label: '温湿度告警', view: 'alarm:read', file: '/pages/collection/alarms.js' },
  // 按老师口径暂时隐藏：粮食价格与预警。页面文件保留，取消注释即可恢复。
  // { id: 'collection-prices', label: '粮食价格与预警', view: ['report:read', 'alarm:read'], file: '/pages/collection/prices.js' },
  // 按老师口径暂时隐藏：实时天气与路况。页面文件保留，取消注释即可恢复。
  // { id: 'collection-conditions', label: '实时天气与路况', view: ['monitoring:read', 'gis:read'], file: '/pages/collection/conditions.js' },
  { id: 'collection-backups', label: '备份还原', view: 'backup:read', file: '/pages/collection/backups.js' }
];
