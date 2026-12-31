# pv-progress

這裡只有一頁入口。畫面和資料都不在這個 repo，要用管考窗口給的連結打開才會送過來；沒有連結的人只會看到一行說明。

`map/` 是一張可以換底圖、比較不同年份的地圖，只有程式，沒有任何案件資料。底圖直接向國土測繪中心和 Copernicus Sentinel-2 的公開影像讀取。

選單裡的「Google 衛星圖」要使用的人自己貼 Google Maps Platform 的金鑰（Map Tiles API）。金鑰只存在那個人的瀏覽器，不要放進這個 repo。相關程式在 `map/google.js`；`map/map.js` 是打包過的檔，接到它的地方都是 `gG`、`gL`、`gK`、`gS`、`gU`、`gB`、`gO` 這幾個名字，重新打包時要一起帶過去。依 Google 的條款，這張圖只能單張看，不能和別家的底圖並排。
