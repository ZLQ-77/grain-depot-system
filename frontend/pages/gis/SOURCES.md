# 地图资源

- Leaflet 1.9.4（BSD-2-Clause）：https://leafletjs.com/download.html 。本地文件位于 frontend/vendor/leaflet，保留 LICENSE。脚本、样式取自 https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/ 。
- Natural Earth 1:50m Admin 1 概略行政区（public domain）：https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-1-states-provinces/ ，使用政策 https://www.naturalearthdata.com/about/terms-of-use/ 。
  数据原文件：https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces.geojson 。
  regions.geojson 提取 adm0_a3=CHN 的区域几何及名称、标签坐标，移除无关属性。仅用于课程演示的概略底图，非测绘或行政边界认定依据。
- 可选在线街道底图：OpenStreetMap https://www.openstreetmap.org/copyright ，使用 https://tile.openstreetmap.org/{z}/{x}/{y}.png ，保留地图右下角署名。默认不加载在线瓦片，不做批量下载或离线缓存。
