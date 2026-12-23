"""scripts/backup.py: защита рабочей базы, удаление только своих файлов, шифрование."""
import base64
import os
from datetime import datetime, timezone
from pathlib import Path

import pytest

from scripts import backup as bk

KEY = base64.b64encode(b"k" * 32).decode()


@pytest.mark.parametrize("target", [
    "postgresql://u:p@db.example:5432/mathlingo",               # та же база
    "postgresql+psycopg2://x:y@DB.EXAMPLE/mathlingo",          # тот же адрес в другой записи
    "postgresql://u:p@other-host:5432/mathlingo",              # то же имя базы
    "postgresql://u:p@db.example:5432/mathlingo_copy",         # нет «restore» в имени
    "postgresql://u:p@db.example:5432/",                       # без имени
])
def test_restore_refuses_active_or_ambiguous_target(target):
    with pytest.raises(bk.BackupError):
        bk.check_restore_target(target, "postgresql://u:p@db.example:5432/mathlingo")


def test_restore_accepts_isolated_target():
    bk.check_restore_target("postgresql://u:p@localhost:55432/mathlingo_restore_test",
                            "postgresql://u:p@db.example:5432/mathlingo")


def test_prune_only_own_files_and_never_the_newest(tmp_path: Path):
    names = ["mathlingo_20261201T000000Z.dump", "mathlingo_20261210T000000Z.dump.enc",
             "mathlingo_20261218T000000Z.dump", "mathlingo_20261219T000000Z.dump",
             "mathlingo_important.dump", "notes.txt", "mathlingo_20261201T000000Z.dump.bak", "users.dump"]
    for n in names:
        (tmp_path / n).write_text("x")
    (tmp_path / "mathlingo_20261201T000000Z.dump.json").write_text("{}")
    now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
    victims = {p.name for p in bk.plan_prune(tmp_path, keep=2, max_age_days=5, now=now)}
    assert victims == {"mathlingo_20261201T000000Z.dump", "mathlingo_20261210T000000Z.dump.enc"}
    assert {p.name for p in bk.plan_prune(tmp_path, keep=0, max_age_days=None, now=now)} >= {"mathlingo_20261218T000000Z.dump"}
    assert "mathlingo_20261219T000000Z.dump" not in {p.name for p in bk.plan_prune(tmp_path, keep=0, max_age_days=None, now=now)}
    dry = bk.prune(tmp_path, keep=2, max_age_days=5, apply=False)       # по умолчанию — ничего не удаляет
    assert "mathlingo_20261201T000000Z.dump.json" in dry and len(list(tmp_path.iterdir())) == 9
    bk.prune(tmp_path, keep=2, max_age_days=5, apply=True)
    left = {p.name for p in tmp_path.iterdir()}
    assert {"mathlingo_important.dump", "notes.txt", "users.dump", "mathlingo_20261201T000000Z.dump.bak"} <= left
    assert "mathlingo_20261201T000000Z.dump" not in left and "mathlingo_20261201T000000Z.dump.json" not in left


def test_encryption_roundtrip_and_tamper_detection(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("BACKUP_ENCRYPTION_KEY", KEY)
    src = tmp_path / "a.dump"
    src.write_bytes(os.urandom(bk.CHUNK * 2 + 123))
    enc, out = tmp_path / "a.dump.enc", tmp_path / "b.dump"
    bk.encrypt_file(src, enc, bk._key())
    bk.decrypt_file(enc, out, bk._key())
    assert out.read_bytes() == src.read_bytes()
    data = enc.read_bytes()
    enc.write_bytes(data[:-5000])                     # обрезан
    with pytest.raises(bk.BackupError):
        bk.decrypt_file(enc, out, bk._key())
    flipped = bytearray(data)
    flipped[100] ^= 1                                 # изменён байт
    enc.write_bytes(bytes(flipped))
    with pytest.raises(bk.BackupError):
        bk.decrypt_file(enc, out, bk._key())
    enc.write_bytes(data)
    with pytest.raises(bk.BackupError):
        bk.decrypt_file(enc, out, b"z" * 32)          # чужой ключ


def test_key_must_be_separate_and_valid(monkeypatch):
    monkeypatch.setenv("BACKUP_ENCRYPTION_KEY", "short")
    with pytest.raises(bk.BackupError):
        bk._key()
    monkeypatch.setenv("BACKUP_ENCRYPTION_KEY", KEY)
    monkeypatch.setenv("AI_SECRETS_KEYS", f"v1:{KEY}")
    with pytest.raises(bk.BackupError):
        bk._key()
