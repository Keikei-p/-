# 2026-12-03 金額遮断 Rules-only 切替・復旧審査票（NO DEPLOY）

## 固定対象
- project: sales-management-cc116 / cloud.firestore
- main: 23f0f2d52be3590afe3dc0433fa037a51501be99
- baseline Rules Git blob: 6d3f165791188394d473417414e34208cd56bae6
- #831 candidate: 243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72
- candidate Rules Git blob: 9eca5c49957d370bbf092b9783dfa0e97f1a735a
- 候補との差分は activeSecondaryPartnerContext と12箇所の否定条件だけ。main Rulesを正確に復元できる差分を独立確認済み。
- 診断HTMLは本番 Hosting 5bcb1cbd823f82c3 に維持。Rules切替で Hosting、Functions、flags、Auth、Firestore原票を編集しない。

## 既存証跡（再利用）
- #831 comment7340535903: Rules 53/53。#833 run47020906204: 追加売上目標5/5、診断・限定Hosting26/26、公開HTML byte一致、5 CI成功。
- #832 comment7365505458: 本人協力店7/8拒否・件数読取。売上目標GET未検証。独立UID未照合。
- #832 comment7365791994: 本番read-only inventory47021875311。旧内部財務経路・Owner競合検出なし、停止済みprofile/旧memberの不整合あり、現候補Rules未公開、READY backup 48h以内。
- #832 comment7365884855: Rules差分・公開順序監査。
- 現時点の実データ復元適合性と本番直前の全原票一致は別途証跡が必要。READYは復元証明ではない。

## 切替禁止条件
AGENTS.md と docs/SALES_SAFE_CUTOVER.md を優先。次のいずれか未確認なら STOP。旧#380 operatorの固定SHA変更だけでの転用禁止。
1. 正式URLの新しい安全な件数入力・訂正が実アカウントで稼働、旧PWA/PC/iPhone/Androidの実機継続確認。
2. 既存正規Owner/許可社員・協力店のUIDと所属を独立read-only確認。実在売上目標のGET拒否、未設定なら未検証として独立審査。停止中兼務者を再有効化しない。適用可能な実兼務者の本人証明ができない場合は独立審査で未解決を明示、ゲートを勝手に免除しない。
3. 最新READY backupと既存隔離復元証拠の適合、切替直前と後の全件ID/fields fingerprint一致、正規入力競合時に停止。業務データの書き戻し禁止。
4. 現行live releaseの rulesetName と完全なsource bytesを認証済みGETで確認し、上記baselineと一致すること。未知のsourceなら停止。
5. 上記候補SHA・差分・独立人間審査・実費と復旧条件・明示手動承認を記録。旧承認の流用不可。

## 手動切替・復旧の契約（実行コードではない）
- 直前に baseline rulesetName とそのsource blobを取得し、復旧先として固定。候補Rulesの完全一致blobを検査。別の更新がないことを確認。
- 全ゲート成立後のみ候補Rulesetを作り、作成されたsource bytesも照合。現releaseが固定baselineのままである場合だけ cloud.firestore releaseをその候補へ向ける。
- release read-back、候補source、実Owner/協力店権限・件数読取、全件保全の検査。本人実保存/訂正は正規業務証跡のみ。
- 失敗時は現在releaseが自分が適用した候補と完全一致し、baseline rulesetNameとsourceが保全されていることを独立確認してから、承認済み手順で元のrulesetNameを再指定。復旧後もreleaseとsource、既存利用経路を確認する。第三者のrelease変更、認証失敗、照合不能では自動再試行/復旧せず停止。未公開Rulesetの無断削除禁止。
- この手順の実装・実本番手動operator・認証済み復旧試験・独立審査は未完。本文をapply承認と解釈しない。

## 状態
NO DEPLOY。現行アプリの正規業務継続証跡待ち。金額遮断候補は実装済みだが本番全体の遮断完了とは扱わない。
