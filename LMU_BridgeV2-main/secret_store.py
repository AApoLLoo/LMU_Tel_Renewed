"""Encrypt small secrets for the current Windows user (DPAPI), stdlib only.

The ciphertext can only be decrypted by the same Windows account on the same machine.
"""

import base64
import ctypes
from ctypes import wintypes

_CRYPTPROTECT_UI_FORBIDDEN = 0x1


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi(data: bytes, encrypt: bool) -> bytes:
    crypt32 = ctypes.windll.crypt32
    buf = ctypes.create_string_buffer(data, len(data))
    blob_in = _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    blob_out = _Blob()
    fn = crypt32.CryptProtectData if encrypt else crypt32.CryptUnprotectData
    if not fn(ctypes.byref(blob_in), None, None, None, None,
              _CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(blob_out)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(blob_out.pbData)


def protect(secret: str) -> str:
    return base64.b64encode(_dpapi(secret.encode("utf-8"), encrypt=True)).decode("ascii")


def unprotect(token: str) -> str:
    return _dpapi(base64.b64decode(token), encrypt=False).decode("utf-8")


if __name__ == "__main__":
    enc = protect("s3cr3t-é")
    assert "s3cr3t" not in enc
    assert unprotect(enc) == "s3cr3t-é"
    print("secret_store OK")
