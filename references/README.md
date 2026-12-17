# 參考照片（任務點打卡相似度驗證）

把每個任務點的參考照片放在這個資料夾，檔名用任務點 id：

- `library.jpg` — 總圖書館
- `fuzhong.jpg` — 椰林大道傅鐘
- `lake.jpg` — 醉月湖
- `farm.jpg` — 舟山路農場
- `gym.jpg` — 綜合體育館（新體）
- `activity2.jpg` — 第二活動中心
- `engineering.jpg` — 工學院
- `science.jpg` — 理學院（思亮館）
- `management.jpg` — 管理學院
- `extension.jpg` — 進修推廣學院

支援副檔名：`.jpg`、`.jpeg`、`.png`、`.webp`。

有參考照片的任務點，打卡照片會以感知雜湊（dHash）比對相似度，
預設需達 50% 才算成功（門檻可在建房 config 用 `photoSimilarityThreshold` 調整，0–1）。
沒有參考照片的任務點，照片直接接受（仍需 GPS 在 40 公尺內）。

拍照建議：站在玩家最可能站的位置、朝地標最具代表性的角度拍，
避免逆光與太多路人；角度差太多相似度會掉很快。
