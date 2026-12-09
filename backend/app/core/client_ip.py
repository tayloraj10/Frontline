from fastapi import Request


def signer_ip(request: Request) -> str | None:
    """The signer's address for agreement records. Signatures arrive through the Next server, which passes
    the real one in x-client-ip; the other values are only a fallback for direct calls."""
    forwarded = request.headers.get("x-client-ip") or request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else None
