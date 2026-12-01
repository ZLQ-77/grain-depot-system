# 地图资源

- Leaflet 1.9.4（BSD-2-Clause）：https://leafletjs.com/download.html 。本地文件位于 frontend/vendor/leaflet，保留 LICENSE。脚本、样式取自 https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/ 。
- Natural Earth 1:50m Admin 1 概略行政区（public domain）：https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-1-states-provinces/ ，使用政策 https://www.naturalearthdata.com/about/terms-of-use/ 。
  数据原文件：https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces.geojson 。
  regions.geojson 提取 adm0_a3=CHN 的区域几何及名称、标签坐标，移除无关属性。仅用于课程演示的概略底图，非测绘或行政边界认定依据。
- 可选在线街道底图：OpenStreetMap https://www.openstreetmap.org/copyright ，使用 https://tile.openstreetmap.org/{z}/{x}/{y}.png ，保留地图右下角署名。默认不加载在线瓦片，不做批量下载或离线缓存。

## 湖北区划分层（2026-12界面更新）

hubei-districts.geojson 来源于 geoBoundaries gbOpen CHN ADM2，资料年份2017。通过中心点位于湖北省概略轮廓内筛选77个区划几何，保留原始WGS84几何，作为课程演示分区底图；不是最新行政区划认定依据。数据包含不同层级的历史区划，不将其全部称作地级市。

元数据：https://www.geoboundaries.org/api/current/gbOpen/CHN/ADM2/
源数据：https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/CHN/ADM2/geoBoundaries-CHN-ADM2_simplified.geojson
元数据列明许可证：Open Data Commons Public Domain Dedication and License (PDDL) v1.0。地图角落保留geoBoundaries来源及资料年份。
