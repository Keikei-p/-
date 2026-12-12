# RR006 工程09 第1段階の限定復旧｜Muse実装監査

## 2026-12-12 正式handoff接続の差分（未採用・未実行）

`rr006-stage1-handoff.mjs` と専用入口 `rr006-stage1-recover.mjs` を追加。
既存 `freshReleaseCoordinator.handoff` のFunctions分岐に、Owner承認の
`stageOneRecovery` が存在する場合だけの限定分岐を用意した。通常の照合と
他の段階は既存処理を使用する。共有journalの書込みは既存の1回の世代CASを共用し、
Functions PATCH、再デプロイ、Rules/Hosting切替は発行しない。

固定main、承認済みPR849とそのtree、現在のPR851 head、クリーンなcheckout、
変更ファイルの許可一覧、両PRの未解決CHANGES_REQUESTEDを専用入口で確認する。
固定main自体と通常の公開入口は変更しない。Muse監査原本は新しい接続コードの
確定コミット、実際のclaim/generation、3原本とjournal原本、ZIP比較証跡、
費用原本、署名欠落リスクを同じscopeに結合する。

独立採用監査の機械可読原本は `nico-rr006-stage1-adoption-review-v1`。
`scope` は `stageOnePins` 全項目に `codeRevision` と
`archiveComparisonSha256` を加えたもの。`reviewer=Muse`、
`independentOfImplementation=true`、`result=PASS`、`blockingFindings=[]`、
`previousOperatorStopped=true`、24時間以内の `reviewedAt` が必要。
`checks` の timestamps/rawEvidence/journal/archiveComparison/casIntegration/
residualRisk/cost は全てPASSを要求する。これを実装側で発行しない。

Ownerの既存handoff承認項目に `stageOneRecovery` を追加する。
fixedMain/verifierRevision/codeRevision/auditSha256/archiveComparisonSha256/
costPlanSha256/costReviewSha256/billingSha256 と
`explicitRiskAccepted=true`、`residualRisk=unsigned-source-to-image-same-build-window-upload-not-excluded`
が必要。旧操作者停止は本人確認に基づく。先行資料提出承認から推定しない。

費用原本は1,614円、上限1,700円、余裕86円。原本時刻は
2026-12-11T12:18:52.494Zで、24時間を超えれば停止する。
GET照合の前後で費用・監査の鮮度を検査する。費用原本更新は別差分監査が必要。

検証は承認validator新規13件、影響を受ける既存ランナー44件の合計57件PASS。
さらに非公開journalと保存した公式API応答を用いるオフライン再生13件PASS。
再生中のOwner/Muse承認は試験用の模擬入力であり、正式承認原本ではない。
再生は単一CAS、二度目拒否、原本改変、旧操作者未停止、リスク未受理、
現況差分、CAS競合時の非再試行を確認した。本番CASは未実行。

実環境GETはEVIDENCE_MATCHED、journal世代1796920703540824不変。
署名付き由来の代替採用、接続コードのMuse独立監査、Owner本人承認は未成立。
専用入口の実行には既存gh認証も必要で、この端末のghは401のため未確認。
実行時は `--verify <既存リリース承認ID> <handoff承認ID> <非公開証跡dir>`、
次に同引数の `--execute` を使用する。execute時のみ既存の
`NICO_COMPATIBLE_CONFIRMATION` を要求する。CAS結果が不明なら再試行せずGETで確認する。

正式復旧後も第1段階のcheckpoint後の実認証業務証跡が必要。
その後、工程09の残り10段階→工程10 Hosting→工程11実機/業務/データ保全→
工程12完成判定の既存順序と各ゲートを維持する。

以下は接続前の監査基準の履歴であり、上記差分の採用承認を意味しない。

状態は `REVIEW_REQUIRED`。2026-12-11のMuse追補20で限定復旧の設計方向が評価された。CEOは実装・隔離検証・独立監査を指示した。代替証跡の採用と本番復旧は正式承認待ち。

## 適用範囲と実装

- 固定main `628dc40bd39433cc6462292e1da65826191f06d3` の試行 `rr006-20261210` で、実更新済みの第1段階 `getPartnerPublishedTabs` の成功操作1件。関数、操作、ビルド、ソース2世代、配信リビジョン、イメージをコード内で固定する。
- 独立モジュール `verifyRr006StageOneRecords` は固定Google APIへボディなしHTTPS GETのみを発行し、リダイレクト、エラー、タイムアウト、非200を拒否する。対象の実行ランナー、ワークフロー、権限、承認処理には接続しない。
- Functions成功操作のレスポンスでソース世代・ビルド・リビジョンを結合する。Cloud Buildの成功とBuildpacks出力先、Artifact Registryのdigest、Cloud Runの単一コンテナと100%配信を照合する。ビルド窓はナノ秒精度で判定する。
- 既存の保全指紋を使い、対象関数の許容差分は承認済みフラグとソース世代フィールド2箇所に限定する。対象外23関数、Rulesリリース、Hosting基点を照合し、証跡取得の前後で変化を検出する。Rulesの再切替、ZIPの再取得、既存57件の再実行は行わない。
- ログは補助証跡。Cloud Loggingのエントリ取得APIはPOSTのため、照合処理は呼ばない。既取得の2件について、監査で固定した原本バイト列SHA-256、完全な取込ID、各行のSHA-256、プロジェクト・Build・時刻・ソースまたはdigestを照合する。欠落、重複、改変は拒否する。

## 残余リスク

Google管理記録の相互整合は確認できる。署名付きsource-to-image来歴は生成されておらず、ビルド窓内に別の処理が同一digestをレジストリへ送信した可能性を時刻だけで排除できない。ログ文字列にも発行元の署名がない。取得前後の比較は、最終読取り後の競合を防げない。復旧時は既存の世代一致CASと排他を維持する。

隔離テストではGoogle応答の形を模擬した。旧ZIP一致・設定差分・57件は既存証跡として引き継ぐ。新モジュールによる実環境一式の照合、補助ログ完全原本の独立固定、正式CASは未実施。

## 正式承認と実行の条件

1. Museが本差分と隔離テストを独立監査し、正規APIの応答仕様、照合の不足、残余リスクを判定する。
2. 採用する場合は、Ownerが今回の対象と残余リスクを明示的に承認する。対象コードの確定コミット、Muse監査・既存ZIP・補助ログ原本のSHA-256、既存の試行binding、実claim ID、固定journal世代・指紋、旧操作者停止を既存承認経路へ結合する。モジュールへの入力はこの承認済み記録から取得する。
3. 費用差分の受理額は1,614円、税込上限は1,700円、残余86円。追補20の受理を引き継ぎ、実行前に費用証跡の鮮度（2026-12-12 21:18 JSTまで）、既存の私有GCS原本固定とOwner承認条件を満たす。
4. 承認された実行経路で現物を照合し、既存handoffと同等の認可と排他の下、成功時だけ既存形式の世代一致CASを1回使う。競合や結果不明は停止し、手動編集・再PATCH・再デプロイ・強制解除を行わない。次段階は正式checkpointの読戻しと既存の必須業務証跡を確認してから進める。

Museへの審査依頼は第1段階に限る。現時点 `RELEASE_READY=NO`、Functions正式0/11、Hosting未公開。
