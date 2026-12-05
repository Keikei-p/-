# NICO 本番公開の実行環境と再開

公開・復旧の正本は [Issue #832](https://github.com/Keikei-p/-/issues/832) と固定コミットの [Cloud Shell手順](https://github.com/Keikei-p/-/blob/144ca91e8c8b73bca162acf54890169ed258f7fb/docs/release-handoff/2026-12-04/CLOUD_RETRY.md)。この文書は固定ランナーの手順と手動ゲートを補足する。

## 実行場所と認証

- 正式経路は既存の認証済みCloud Shellの `~/.nico-release-003-cloud`。固定 `checkout`、旧試行 `rr005`、新規試行の状態をこの場所で引き継ぐ。Codex Cloudの作業フォルダとは独立している。端末再起動後に再接続した場合は、同じ作業領域の状態を照会してから続ける。
- 職場PCのCodex Localは開発、確認、スマホからの依頼の受け口に使える。既存クローンは開発用に保持する。PCから本番ランナーを実行する代替経路は、同じ固定ファイル、journalの保全、認証、実行許可を確認できた場合に限り正規化する。PowerShell、Firebase CLIの存在はツール一覧で報告する。今回の固定Cloud Shellランナーの事前確認自体にはGit、GitHub CLI、Python、Node.js 22以上、gcloudを使う。
- 公式アプリのFirebaseログイン、ブラウザのGoogleログイン、GitHub CLI、gcloud CLI、ADCは別々に確認する。Cloud Shellの `Authorize` が終わっても運用者のADCが有効とは限らない。ADCのメタデータにアカウント情報がない場合は、既存管理者がGoogleの正規認証を完了する。トークン表示やコピー、サービスアカウント鍵作成、権限追加は行わない。
- スマホではIssue #832で依頼と匿名結果を確認する。Googleの認証、公開の手動ゲート、資格情報や画面の取扱いは実行環境を表示できるPCで行う。認証済みCloud Shellを再開するときは、準備できた段階で保留中のjournalを先に読む。

## 読み取り診断

Python標準ライブラリのみ。固定の運用環境で、ランナーを保管した既存ディレクトリと対象試行を指定する。

```sh
python3 -B tools/production/nico-release-environment.py \
  --runner-dir "$nico_runner_dir" --attempt "$nico_attempt" \
  --diagnostic-comment "$nico_diagnostic_comment" --live
```

`--live` のない実行はローカル状態のみ確認する。指定するとGitHubの固定参照とOwner診断記録、ADCでのRules／Hostingメタデータを読み取る。診断JSONが参照する匿名診断原本とMuse原本が手元にある場合は、それぞれ `--diagnostic-evidence` と `--muse-review` で指定すると実バイトを照合できる。GitHubのコメントIDで診断を選び、一致したハッシュを別の試行へ流用しない。

- `ADC_METADATA_INCOMPLETE` または `ADC_TOKEN_UNUSABLE` はADCの経路を確認する。Googleの正規認証後も、トークンの出力を抑えた形で再確認する。
- Firebase APIの `HTTP_401` は資格情報、`HTTP_403` はアカウント・対象プロジェクト・既存のAPIアクセスを確認する。許可されていない権限を付け足さない。
- `NOT_CREATED` は旧試行とライブ基点を固定ランナーで確認してから、新規試行の `prepare` と `status` に進む。 `INCOMPLETE_PRESERVE_ATTEMPT`、`RECONCILE_REQUIRED`、`PLAN_MISMATCH` は停止状態。失敗した試行を上書きせず、既存の調整・復旧手順に従う。公開済み段階や保留中操作の結果が判明する前に再実行しない。
- `CURRENT_RECORD_HASH_FIELDS_ONLY` はGitHubのOwner記録の構造と日付を確認した状態。正式診断ランナーの配信実体確認や原本照合とは区別する。診断、費用、排他の有効期限は既存ゲートで判定する。
- このコマンドの終了コード0はレポート出力成功を示す。公開承認、実行環境の自動審査、公開処理を代行しない。

## 証跡・承認・引継ぎ

| 時点 | 確認・記録 |
|---|---|
| 通常開発 | 変更ファイルと影響範囲に絞る。合格済みの機能、既存UI、本人診断、復元の証跡は固定候補・対象・期限が合う範囲で再利用する。 |
| 公開準備 | Issue #832を作業状態の正本にする。候補とランナーのコミット、診断コメントID、Muse原本SHA-256、journalの匿名状態を更新する。Museは既存の共通記憶と台帳運用を維持する。 |
| 公開直前 | Owner記録の同日鮮度、稼働基点、既存復旧証跡、費用証跡と無料枠、原票レビューの鮮度、業務書込・費用の排他を一括確認する。復旧込み350円、税込上限500円。 |
| 公開・確認 | 該当試行の新しいOwner正式承認と既存手動ゲートを通してRules、Functions各段階、Hostingの順に進む。公式URLで配信、実務継続、協力店への金額遮断を確認し、復旧の可否と合わせて報告する。 |

現在の試行の診断記録は [#7435817627](https://github.com/Keikei-p/-/issues/832#issuecomment-7435817627)、資格情報の停止記録は [#7436046924](https://github.com/Keikei-p/-/issues/832#issuecomment-7436046924)。準備可否と公開完了は別の状態として管理する。
