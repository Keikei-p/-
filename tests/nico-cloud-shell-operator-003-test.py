"""Only the new Linux operator is tested; no network, secrets or Firebase writes."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("operator003", Path(__file__).resolve().parents[1] / "tools/production/nico-cloud-shell-operator-003.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class PortableOperator(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.patches = patch.multiple(m, WORK=root, PLAN=root / "functions-plan.json",
                                      JOURNAL=root / "functions-journal.json", HOST=root / "hosting-plan.json",
                                      CHECKOUT=root)
        self.patches.start()
        self.addCleanup(self.patches.stop)
        self.journal = {"planHash": m.FUNCTION_PLAN, "done": [], "inventory": {}}
        self.write(m.PLAN, {"planHash": m.FUNCTION_PLAN, "plan": {"stages": [{"name": "x/getPartnerPublishedTabs"}, {"name": "x/getOwnerPartnerTabPublication"}]}})
        self.write(m.HOST, {"planHash": m.HOSTING_PLAN})
        self.write(m.JOURNAL, self.journal)
        self.write(root / "recovery-complete.json", {"functionsPlanSha256": m.FUNCTION_PLAN, "hostingPlanSha256": m.HOSTING_PLAN, "rulesPlanHash": m.RULES_PLAN})
        self.runner = patch.object(m, "run")
        self.invoke_mock = self.runner.start()
        self.addCleanup(self.runner.stop)

    def write(self, path, value):
        path.write_text(json.dumps(value))

    def test_rules_apply_rejects_wrong_manual_confirmation(self):
        with patch("builtins.input", return_value="no"):
            with self.assertRaisesRegex(RuntimeError, "MANUAL_CONFIRMATION_REQUIRED"):
                m.operate("rules-apply", ["123"])
        self.invoke_mock.assert_not_called()

    def test_rules_apply_delegates_to_original_exact_runner(self):
        expected = "CONFIRM_NICO_RULES_APPLY " + m.RULES_PLAN
        with patch("builtins.input", return_value=expected):
            m.operate("rules-apply", ["123"])
        args, kwargs = self.invoke_mock.call_args
        self.assertEqual(args[0], ["node", m.RULES, "apply", "123", str(m.PLAN), str(m.JOURNAL)])
        self.assertEqual(kwargs["env"]["NICO_RULES_CONFIRMATION"], expected)

    def test_inherited_confirmation_not_used(self):
        with patch.dict(os.environ, {"NICO_RULES_CONFIRMATION": "injected"}), patch("builtins.input", return_value=""):
            with self.assertRaisesRegex(RuntimeError, "MANUAL_CONFIRMATION_REQUIRED"):
                m.operate("rules-apply", ["123"])
        self.invoke_mock.assert_not_called()

    def test_pending_function_requires_reconciliation(self):
        self.journal["pending"] = {"index": 0}
        self.write(m.JOURNAL, self.journal)
        with self.assertRaisesRegex(RuntimeError, "RECONCILE_REQUIRED"):
            m.operate("function-stage", ["123"])
        self.invoke_mock.assert_not_called()

    def test_next_stage_requires_prior_business_receipt(self):
        self.journal["done"] = [{}]
        self.write(m.JOURNAL, self.journal)
        with self.assertRaisesRegex(RuntimeError, "APPROVAL_OR_BUSINESS_ID_REQUIRED"):
            m.operate("function-stage", ["123"])
        self.invoke_mock.assert_not_called()

    def test_hosting_does_not_dispatch_early(self):
        with self.assertRaisesRegex(RuntimeError, "FINAL_STAGES_REQUIRED"):
            m.operate("hosting", ["123"])
        self.invoke_mock.assert_not_called()

    def test_recovery_refuses_existing_state(self):
        with self.assertRaisesRegex(RuntimeError, "EXISTING_STATE_DO_NOT_OVERWRITE"):
            m.recover()
        self.invoke_mock.assert_not_called()

    def test_hosting_rollback_requires_exact_version(self):
        with self.assertRaisesRegex(RuntimeError, "EXACT_LIVE_VERSION_REQUIRED"):
            m.operate("hosting-rollback", ["latest"])
        self.invoke_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
