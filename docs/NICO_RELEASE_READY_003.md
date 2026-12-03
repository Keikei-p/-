# NICO RELEASE-READY-003 運用手順

事業コードの固定基準は PR #831 の `243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72`。この手順のWorkflow・ランナーは別のレビュー対象。現行Hostingの固定基準は #833 の診断公開後 `sites/nico-factory/versions/5bcb1cbd823f82c3`。診断のraw SHA-256は `bebf426882ccedf2a5e17d410277466e050ac7bfbdcba357e1911facc4f76249`。診断ファイル、PWA、既存の33パスを引き継ぎ、`/index.html` だけを置換し24パスを追加する。既存設定に `/v1/owner-visible-counts` のFunctions rewrite 1件を追加する。 [診断先行公開の証跡](https://github.com/Keikei-p/-/issues/832#issuecomment-7365443243)

## 職場PCでの読み取り計画

認証済みの職場PCにPowerShell 7.2以上、Node.js 22、Git・gh・gcloud ADCが必要。資格情報、会社・原票ID、個人情報や金額を証跡に含めない。チェックアウトに固定候補のGitオブジェクトを取得した後、同じディレクトリで以下を実行する。`-StagingObjects` は4 ZIP名をキー、既存GCSオブジェクト名を値にしたJSON。`-StagingPrefix` は確認できた場合だけ指定。両方を省略すると、既存固定バケットの指定世代をGETで探す。

```powershell
git fetch --no-tags origin 243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72
pwsh -NoProfile -File .\tools\production\Invoke-NicoRelease003.ps1 `
  -Mode Plan -WorkDirectory .\nico-release-003-plan
```

4 ZIP/56エントリーと復旧6 ZIPのSHA-256、バケットのPAP `enforced` とUBLA、24関数のrevision・既存フラグ、現行Hostingの33パスと設定を照合。`functions-plan.json` と `hosting-plan.json` の `planHash` を承認記録に使う。オブジェクト名を含む計画、実行ジャーナル、ダウンロード素材は社内で保管する。PAP、世代、原バイト、33パス、版変動の不一致はいずれも停止。別のZIPやバケットを使わず、実ファイルが見つからない場合は作成・アップロードを行わない。

## 承認と段階公開

以下を一度にレビューする。既存のOK記録は同じアカウント条件・候補・配信版と対応する場合に再利用できる。Ownerの証跡は4原票のGET/LIST許可。協力店・独立UID・有効な兼務者は対象所属で新診断の各GET/LISTが明示的に拒否されること。認証失敗、所属不明、停止中のアカウントは合格に数えない。自社・協力店の正規業務の保存・訂正を確認し、対象期間の商材・個人・班・合同集計、報告文、日別、履歴、目標日割りが一致すること。PC・実iPhone・実Android・既存PWAの操作を記録し、元データのバックアップと隔離復元、原票・件数・履歴の保全を独立確認する。架空の本番実績、再招待、パスワード変更、アカウントの有効化、Rules変更はいずれもこの公開に含まない。

承認はリポジトリOwnerが [Issue #832](https://github.com/Keikei-p/-/issues/832) に公開可能な匿名の証跡参照だけを含むJSONコメントとして記録する。次のフィールドを使う。費用の数値は既存実費、未実行分と全復旧分の保守的な見積、明示承認した上限。フラグだけの更新でもrevisionや実行費用への影響を確認する。継続課金が増える場合は停止する。各段階の初回実行でPowerShellが表示する正確な確認文字列を使用する。

| フィールド | 値 |
| --- | --- |
| `candidate` | 固定候補SHA |
| `functionsPlanSha256` / `hostingPlanSha256` | 各読み取り計画の `planHash` |
| `approvedForFunctionSources` / `approvedForFunctionFlags` / `approvedForHosting` | 該当段階を承認した場合だけ `true` |
| `recurringCostAdded` | `false` |
| `costJpy` | `{ "incurred": 数値, "remainingWithRollback": 数値, "approvedCeiling": 数値 }` |
| `evidence` | `finance`, `fixedArchives`, `oldClients`, `backupRestore`, `independentReview`, `costReview`, `existingAccountsAndRealSaves`, `physicalDevicesAndOldPwa`, `backupRestoreAndOriginalData`, `fixedSourcesAndFunctionStages`, `authenticatedRankingAndTabs` の各匿名証跡参照。Hostingの実行前には全項目が必要 |
| `finalFunctionsInventorySha256` | すべてのFunctions段階が合格したときの `inventorySha256`。Hosting直前に実際の24関数で再照合する |

1. `-Mode FunctionStage -ApprovalCommentId <ID>` を1回ずつ実行する。候補4 ZIPを使うソース限定更新の順は `getVerifiedJointCountRanking`、`getPartnerPublishedOptionalTab`、`listHubPartnerCounts`、`correctHubPartnerCounts`、`getPartnerWorkspace`、`submitPartnerWorkspaceCounts`。既存のフラグ・IAM・構成を保持する。結果が不明な場合はジャーナルの `pending` とCloud Functions操作を照会するまで停止する。次の関数を実行する前に、Cloud Buildの固定入力、Cloud Runのdigest・revision・100% traffic、24関数の保全と通常動作を確認する。
2. 同じコマンドの次の段階はフラグのみ。既存タブ設定3関数（`getPartnerPublishedTabs`、`getOwnerPartnerTabPublication`、`setOwnerPartnerTabPublication`）のソースは保持し、承認された公開フラグだけを有効化する。続けて追加タブ、合同ランキング、Owner一覧、Workspace読取、Workspace保存、Owner訂正の順。会社コード、既存ログイン経路、既存の権限と商材ON/OFF非依存の件数経路を維持する。認証済みのランキング・タブ・保存／訂正の結果が不足していれば次段階を止める。
3. 既存のHosting版をベースとした承認済み計画でのみ `-Mode Hosting -ApprovalCommentId <ID>` を実行。Workflowが `main` でレビュー済みの場合のみ有効。33の既存パスを照合し、57パスと設定を確定後に再照合。最新版が変われば公開停止。関数直URLが匿名401かつ `no-store` を返すまで公開しない。公開後は正式ルートの匿名401、診断・index・クライアントの判定を確認し、承認済み実アカウントで正式ルートと件数連携を最終確認する。HTTP 401の匿名確認は認証済みの業務確認ではない。

## 復旧

Hostingを公開した後の異常は `-Mode HostingRollback -ExpectedCurrentVersion <公開操作が記録した版>`。計画ラベルと現行版が一致するときだけ `5bcb1cbd823f82c3` を再公開する。#833診断はこの版に含まれる。別の変更が入った場合は新しい現行版を確認し、競合するまま操作しない。

続いて `-Mode FunctionRollback` を1回ずつ使用する。成功済み段階を逆順に戻す。フラグは対象キーのみ従前値へ戻し、ソースは6世代・SHA-256照合済みの旧ZIPを使用。旧バイトで生成された新revisionをCloud Build入力・実稼働イメージ・トラフィックとともに確認する。未確定の操作が残る場合はジャーナルを編集せず、操作ID、稼働revision、実ソース世代と設定をCloud Consoleで読み取る。失敗が確定した段階の個別手動復旧をOwnerと判断し、完了済みの重複更新、過去実績の書き戻し、Rules変更は行わない。 [Functions更新API](https://docs.cloud.google.com/functions/docs/reference/rest/v2/projects.locations.functions/patch) · [Hosting復旧](https://firebase.google.com/docs/hosting/manage-hosting-resources#roll_back)
