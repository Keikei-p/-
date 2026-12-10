# NICO 本人ログイン依存を減らす自動監査（Draft / NO DEPLOY）

目的：毎回の本人診断を必要最小限にする。実環境の所属構成とRulesの固定版を自動照合する。
#831/#834/#837 の固定候補・公開ランナー・承認・journal は一切変更しない。

## 実行内容

- 実稼働Rulesetの原文 Git blob を既知の旧版・新版と厳密照合。未知版は停止。
- 本番Firestoreのユーザー・会社・所属・関係・兼務メタデータだけを読み取り専用トランザクションのスナップショットで取得。上限1000読取の予約（クエリ上限分も予約）。金額原票、認証資格情報コレクションは読まない。
- 既存の workspace-identity.cjs の scope() を固定blobで再利用。Admin Auth getUser の有効・メール確認状態を照合。本人のトークンを生成・抽出・偽装しない。actor() は呼ばない。
- 自社Ownerと同じHubの協力店所属、旧Rulesでの旧自社権限経路、新Rulesでの兼務遮断条件、停止中・不整合を分類。
- 出力は匿名の判定、版、時刻だけ。氏名、UID、メール、原票・金額、トークンを出さない。
- 実行前後にRuleset名・更新時刻・版を照合。Auth状態はFirestoreスナップショットとは別時点の観測。

## 実行方法（独立差分承認後、既存認証済み作業環境のみ）

既存の無料枠余裕と認証済みADC、既存 functions/node_modules の Firebase Admin SDK を確認する。新規課金、SDKインストール、権限付与は無断で行わない。固定mainの作業ディレクトリを変更せず、別のレビュー済みチェックアウトで実行する。

```powershell
$env:FIREBASE_PROJECT_ID = 'sales-management-cc116'
$env:NICO_AUTO_FINANCE_MODE = 'READ_ONLY'
node tools/production/nico-auto-finance-evidence.mjs --read-only
```

費用上限は既承認範囲を超えないこと。実環境での無料枠、ADC、SDK、権限は未実証。メタデータ不整合や上限超過・認証不足で停止し、再試行を自動ループしない。

## 判定の意味

- metadataEvidence=PASS は「読み取り専用構造監査の範囲における合格」であり、本人の実トークン GET/LIST、実件数API成功、通常保存、Hosting/Functionsの実配信同一性を意味しない。
- 兼務の旧所属が有効なら旧Rulesでの金額読取経路を警告する。停止中の兼務は独立した未解決判定とし、復活させない。
- 実アカウントのログイン状態や取り消し済みトークン、ブラウザ旧PWA、間接漏洩をこの監査だけで証明しない。
- 現行の本人確認ゲートは維持する。常に releaseReady=false / substituteForAuthenticatedApproval=false。自動で承認JSONを作らない。
- 今後の代替証拠方式は、固定候補の既存Emulator証跡、実稼働Rules/Functions/Hostingの一致、実メタデータの監査、正規業務継続の証跡を結合し、独立Muse査読とCEOの明示受入を受ける。必要なら実セッション確認を一度だけ行う。現行契約上の必須確認を省略しない。
- 既存の本人診断証跡は有効条件に従って再利用し、既存の固定リリースをこのDraftの完成まで止める新規必須条件にはしない。

## テスト（架空データのみ）

```bash
node --test tests/nico-auto-finance-evidence.test.mjs
```

このDraftは本番権限・実績・既存UI・Rules・Functions・Hostingを変更しない。
