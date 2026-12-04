# NICOの再試行

## 通常業務を続けたまま確認する

現行Hostingの診断HTMLは Git blob `c06426dfc757aca7b4241746bbf6314434a383e0`。協力店の会社GET拒否は旧Rulesでも起きる。診断は、同じタブのOwner引継ぎ、東京日付、Ownerが確認した有効協力店一覧、協力店本人の件数APIがそろわなければ未確認となる。前回どれが欠けたかは、当時の結果画面からは確定できない。

診断の修正はステージング生成器だけ。旧診断の金額マスクとGET/LIST拒否条件を維持する。別UIDの同一タブ引継ぎ、協力店本人の件数読み取り、4原票のGET/LIST拒否が同じ診断で確認できた場合に事前欄が合格する。ログイン変更で結果をクリアし、東京の日付が変わると引継ぎと表示を失効させる。リロード後は診断専用ログイン状態が残る場合もあるので、同じタブでOwner診断からやり直す。ID、値、トークンは証跡に含めない。

既存の固定計画で進める経路は、公開中の診断で同じタブの引継ぎを実アカウントで再現し、それを独立確認する。現行HTMLのSHA-256は `bebf426882ccedf2a5e17d410277466e050ac7bfbdcba357e1911facc4f76249`。修正版は別の承認とHosting差分監査が必要。修正版を先に公開する案では、旧版 `5bcb1cbd823f82c3` に固定されたRules前後チェック、Hosting計画と復旧先の固定を更新する。独自のOriginへのログインや仮のアカウントは使わない。

## Cloud Shellの既存作業を引き継ぐ

`rr005` は元のjournalを含めて保持する。承認 #7386690006 と復旧承認 #7386963842 は前進に使わない。下記のファイルをレビュー済みのコミットから取得して既存の #835 ランナーと同じディレクトリに配置する。元の #835 チェックアウトと `rr005` を使う。次の準備コマンドは本番を読み取って固定基点を検証し、別ディレクトリに新しいjournalを作る。

```bash
retry() { python3 ./nico-release-retry-003.py ./nico-cloud-shell-operator-003.py rr005-retry-20261204 "$@"; }
retry prepare && retry status
```

既存の候補、Rules、Functions計画、Hosting計画または復旧済みjournalが一致しなければ停止する。中断した作業ディレクトリは残し、自動で削除・上書きしない。

## 将来の公開を開始する

1. 公式URLで同一タブのOwner→協力店本人を検証し、独立したUID照合を含む実結果を匿名記録にまとめる。診断差分の独立受入を、旧業務候補のMuse 7/7とは別に記録する。Ownerは #832 に以下のキーを含むJSONを記録し、業務継続中に `retry diagnostic-check "$proof_id"` が通ることを確認する。未確認はPASSにしない。
   - `preCutoverDiagnostic` の `mode` は `authenticated-production`。`attempt` は新しい作業ディレクトリ名、`candidate` は固定 #831、`diagnosticSha256` は上記の公式診断SHA-256。
   - `observedAt` は実確認日時。`evidenceSha256` と `independentReviewSha256` は実証跡のSHA-256。
   - `checks` は `ownerHandoff`、`partnerMembership`、`independentUid`、`currentCountRead`、`fourFinanceGetAndListDenied` の実判定を含める。
2. Ownerの正式な公開指示を確認する。既存の費用350円・上限500円を使い、期限・無料枠・排他だけを直前照合する。バックアップや復元をやり直さず、ランナーのREADYバックアップ確認を通す。新しい正式承認JSONは `releaseReadiness` に `attempt` と文字列の `diagnosticCommentId` を含め、証跡を確認済みの条件だけを設定する。通常業務の保存・訂正を止めた直後にOwnerが #832 に投稿する。
3. 手動確認を表示する既存ランナーで開始する。Rules後の本人確認と原票保全証跡を別のOwnerコメントで登録し、RulesVerify合格時に保存・訂正を再開する。

```bash
retry rules-start "$proof_id" "$approval_id"
retry rules-verify "$post_rules_approval_id"
```

4. 既存ランナーの `retry function-stage "$stage_approval_id" "$previous_stage_business_id"` を1段階ずつ利用する。初回のみ直前段階IDを省く。9段階の業務確認後に `retry hosting "$final_approval_id"` を実行し、Actions完了、配信SHA、正式URLの既存ログイン・入力・集計・権限・原票保全を確認する。

## 異常時

```bash
retry rules-reconcile
retry rules-rollback "$new_rollback_owner_comment_id"
```

Rules単体の復旧はFunctions 0/9、pendingなし、Hosting未変更、期待するlive Rulesと新しいOwner復旧承認が成立した場合に限る。Functions操作が不明なら `retry function-reconcile`。Hosting後は `retry hosting-rollback "$exact_live_version"`、続いて必要なFunctionsを `retry function-rollback` で1段階ずつ逆順に戻す。後続変更があればRules単体復旧の依存関係を先に照合する。結果不明の操作を再適用しない。旧版への復旧後は旧版の保護範囲であり、新版の金額遮断完了として扱わない。
