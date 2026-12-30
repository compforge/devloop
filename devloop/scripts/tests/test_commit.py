"""RepoKit selects commit content. Devloop verifies the plan and result identities."""
from tempfile import TemporaryDirectory
from unittest.mock import patch

from _testkit import _git, _git_out, _load_script, run_main
from _repo_fixture import make_repo
from domain import commit

REPO = "/tmp/devloop-commit-contract"
HEAD = "a" * 40
TREE = "b" * 40
INDEX = "c" * 64
SHA = "d" * 40


def report(**updates):
    data = dict(checkout=REPO, action="plan", branch="topic", head=HEAD, tree=TREE,
                indexFingerprint=INDEX, mode="files", paths=["src"], changes=[dict(path="src/a.py", newMode="100644")],
                empty=False, attempted=False, confirmed=False, diagnostics=[])
    data.update(updates)
    return dict(outcome="succeeded", data=data)


def prepared():
    return commit.Prepared(REPO, "topic", HEAD, TREE, INDEX, "files", ("src",), ("src/a.py",))


def created(**updates):
    return report(action="create", attempted=True, confirmed=True, commit=SHA, actualTree=TREE,
                  parents=[HEAD], indexInstalled=True, **updates)


def test_prepare_passes_explicit_scope_to_repocli():
    with patch.object(commit, "_call", return_value=report()) as call:
        assert commit.prepare(REPO, "topic", ["src"]) == prepared()
        call.assert_called_once_with(REPO, "plan", ["--mode", "files", "--file", "src"])


# +case=Tracked templates remain selectable under a later ignore rule. Directory selection adds only non-ignored untracked files.
def test_prepare_respects_git_tracking_and_ignore_rules():
    with TemporaryDirectory() as root:
        repo = make_repo(root)
        config = repo / "config"
        config.mkdir()
        template = config / ".env.example"
        template.write_text("PORT=8000\n")
        _git(repo, "add", "config/.env.example")
        _git(repo, "commit", "-qm", "Track configuration template")
        (config / ".gitignore").write_text(".env*\n")
        (config / ".env").write_text("PORT=8080\n")
        template.write_text("PORT=9000\n")
        settings = config / ".vscode" / "settings.json"
        settings.parent.mkdir()
        settings.write_text("{}\n")

        assert commit.prepare(str(repo), "main", []).paths == ("config/.env.example",)
        selected = commit.prepare(str(repo), "main", ["config"])
        assert set(selected.paths) == {"config/.env.example", "config/.gitignore", "config/.vscode/settings.json"}
        assert not _git_out(repo, "diff", "--cached", "--name-only")


def test_default_selection_is_tracked_and_plan_identity_must_match():
    with patch.object(commit, "_call", return_value=report(mode="tracked", paths=[])) as call:
        commit.prepare(REPO, "topic", [])
        assert call.call_args.args[2] == ["--mode", "tracked"]
    for update in [dict(branch="other"), dict(checkout="/other"), dict(head=""), dict(tree="bad"),
                   dict(indexFingerprint="bad"), dict(changes=None), dict(empty=True), dict(attempted=True)]:
        with patch.object(commit, "_call", return_value=report(**update)):
            try: commit.prepare(REPO, "topic", ["src"]); assert False
            except commit.CommitError: pass


def test_create_reports_index_recovery_and_stops_before_push():
    result = created()
    result["data"].update(indexInstalled=False, recoveryPath="/candidate")
    with patch("repokit.cli.run", return_value=result) as call:
        try:
            commit.create(prepared(), "message", [])
        except commit.CommitError as error:
            assert SHA in str(error) and "/candidate" in str(error)
        else:
            raise AssertionError("uninstalled index allowed publication")
        assert call.call_count == 1


def test_empty_selection_has_no_commit_call():
    from dataclasses import replace
    with patch("repokit.cli.run") as call:
        assert commit.create(replace(prepared(),paths=()),"message",[]) == ""
        call.assert_not_called()


# +case=The workflow carries its confirmed commit through StageResult and publish into the exact CLI push argument, even if the local branch later advances.
def test_publish_uses_confirmed_commit_instead_of_rereading_head():
    from types import SimpleNamespace
    flow=_load_script("commit_flow")
    from test_publish import envelope
    repo="/tmp/devloop-push-contract"
    intent=SimpleNamespace(repo=repo,target="main",mode="push",explicit_base=False,message="change")
    with patch.object(flow.commit_domain,"create",return_value=SHA) as create:
        staged=flow.stage_and_commit(intent,prepared(),[])
        create.assert_called_once_with(prepared(),"change",[])
        assert staged.committed and staged.commit==SHA
    result=envelope(targetCommit=SHA,remoteCommit=SHA)
    with patch.object(flow.repokit_cli,"run",return_value=result) as invoke,patch.object(flow.git_state,"rev_parse",return_value="f"*40) as read:
        flow.publish(intent,flow.BranchResult("topic",False),staged,[])
        invoke.assert_called_once_with(repo,("git","push"),["--branch","topic","--commit",SHA,"--remote","origin","--set-upstream"],timeout=300)
        read.assert_not_called()


if __name__ == "__main__":
    run_main(globals())
