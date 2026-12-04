"""Departments sign in with their BoS username (the BoS portal checks the password)."""

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("SECRET_KEY", "test-secret-key")
os.environ["MONGO_URI"] = "mongodb://127.0.0.1:1/"      # unreachable: the app uses mongomock
os.environ.setdefault("BOS_SSO_KEY", "test-key")

import app as sr  # noqa: E402

GOOD = {"ok": True, "username": "BNG_fet_cse", "dept_code": "CSE-JGC",
        "dept_name": "Department of Computer Science and Engineering", "campus": "Jain Global Campus",
        "place": "Bangalore"}


@pytest.fixture()
def client(monkeypatch):
    sr.users_col.delete_many({})
    sent = {}
    monkeypatch.setattr(sr, "bos_check",
                        lambda u, p: dict(GOOD) if (u.lower(), p) == ("bng_fet_cse", "k7m2x9p4qa") else {"ok": False})
    monkeypatch.setattr(sr, "send_bos_link_email", lambda to, code, user: sent.update(to=to, code=code) or True)
    sr.app.config["TESTING"] = True
    c = sr.app.test_client()
    c.sent = sent
    return c


def _login(c, ident, pw):
    return c.post("/api/login", json={"email": ident, "password": pw}).get_json()


def test_wrong_bos_password(client):
    r = _login(client, "BNG_fet_cse", "nope")
    assert r["ok"] is False and "do not match" in r["error"]


def test_first_sign_in_links_the_hod_email_then_the_username_is_enough(client):
    r = _login(client, "BNG_fet_cse", "k7m2x9p4qa")
    assert r["needs_link"] is True and r["department"] == "Department of Computer Science and Engineering"
    with client.session_transaction() as s:
        assert "user_email" not in s
    assert client.post("/api/bos-link/send", json={"email": "someone@gmail.com"}).get_json()["ok"] is False
    assert client.post("/api/bos-link/send", json={"email": "hod.cse@jainuniversity.ac.in"}).get_json()["ok"] is True
    assert client.sent["to"] == "hod.cse@jainuniversity.ac.in"
    assert client.post("/api/bos-link/verify", json={"otp": "000000" if client.sent["code"] != "000000" else "111111"}
                       ).get_json()["ok"] is False
    assert client.post("/api/bos-link/verify", json={"otp": client.sent["code"]}).get_json()["ok"] is True
    u = sr.users_col.find_one({"email": "hod.cse@jainuniversity.ac.in"})
    assert u["bos_username"] == "BNG_fet_cse" and u["department"] == "Department of Computer Science and Engineering"
    # next time: straight in
    client.get("/logout")
    with client.session_transaction() as s:
        s.clear()
    r = _login(client, "bng_fet_cse", "k7m2x9p4qa")
    assert r["ok"] is True
    with client.session_transaction() as s:
        assert s["user_email"] == "hod.cse@jainuniversity.ac.in" and not s.get("admin")


def test_an_existing_hod_account_keeps_its_data_when_linked(client):
    sr.users_col.insert_one({"name": "Dr Head", "email": "head@jainuniversity.ac.in", "password": "x"})
    _login(client, "BNG_fet_cse", "k7m2x9p4qa")
    client.post("/api/bos-link/send", json={"email": "head@jainuniversity.ac.in"})
    client.post("/api/bos-link/verify", json={"otp": client.sent["code"]})
    assert sr.users_col.count_documents({"email": "head@jainuniversity.ac.in"}) == 1
    assert sr.users_col.find_one({"email": "head@jainuniversity.ac.in"})["bos_username"] == "BNG_fet_cse"


def test_admin_email_and_someone_elses_link_are_refused(client):
    sr.users_col.insert_one({"name": "Other", "email": "other@jainuniversity.ac.in", "bos_username": "BNG_sos_cb"})
    _login(client, "BNG_fet_cse", "k7m2x9p4qa")
    admin = next(iter(sr.ADMIN_EMAILS))
    assert client.post("/api/bos-link/send", json={"email": admin}).get_json()["ok"] is False
    assert client.post("/api/bos-link/send", json={"email": "other@jainuniversity.ac.in"}).get_json()["ok"] is False


def test_five_wrong_codes_end_the_attempt(client):
    _login(client, "BNG_fet_cse", "k7m2x9p4qa")
    client.post("/api/bos-link/send", json={"email": "hod.cse@jainuniversity.ac.in"})
    wrong = "000000" if client.sent["code"] != "000000" else "111111"
    for _ in range(5):
        client.post("/api/bos-link/verify", json={"otp": wrong})
    assert client.post("/api/bos-link/verify", json={"otp": client.sent["code"]}).get_json()["ok"] is False


def test_bos_linked_accounts_reset_their_password_in_bos(client):
    sr.users_col.insert_one({"name": "H", "email": "h@jainuniversity.ac.in", "bos_username": "BNG_fet_cse"})
    r = client.post("/api/forgot-password", json={"email": "h@jainuniversity.ac.in"}).get_json()
    assert r["ok"] is False and "BoS portal" in r["error"]


def test_department_names_map_to_this_portal():
    assert sr.bos_department("CeRSSE") == "Department of CERSSE"
    assert sr.bos_department("SSER") == "Department of SSER"
    assert sr.bos_department("Department of Management Studies (PG)") == "Department of Management Studies"
    assert sr.bos_department("Department of Biotechnology and Genetics", "BG-KCH") == "Department of Marine Science"
    assert sr.bos_department("Department of Law") == "Department of Law"


def test_the_back_doors_are_gone(client):
    assert client.get("/dev-login").status_code == 404
    assert not hasattr(sr, "_parse_jwt_payload")
