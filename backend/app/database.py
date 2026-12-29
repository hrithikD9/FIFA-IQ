import logging
import os

import httpx
from dotenv import load_dotenv
from supabase import Client, create_client

from app.core import outbound, written
from app.core.demo import demo_database, demo_mode
from app.core.retry_reads import retry_reads

load_dotenv()

logger = logging.getLogger(__name__)

# Small, because each new connection costs a TLS handshake: with Render's 0.1 CPU, more connections make a page slower.
# Kept for 30 s, so that the next page a person opens needs no new ones.
CONNECTIONS = httpx.Limits(max_connections=10, max_keepalive_connections=10, keepalive_expiry=30)


class SupabaseConfigError(RuntimeError):
    """Raised when Supabase environment configuration is missing or invalid."""


def _get_env_key() -> str:
    # Prefer service role key for backend operations to bypass RLS restrictions
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_KEY")
    if not key:
        raise SupabaseConfigError(
            "Missing environment variable: SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY"
        )
    return key


def _one_request_per_connection(client: httpx.Client) -> None:
    """HTTP/1.1 for a client of the Supabase library, which sends everything over one HTTP/2 connection. Our requests run in
    threads, and httpx doesn't protect that connection: threads break each other's requests, and Supabase then ends it for
    all of them (ConnectionTerminated, "Resource temporarily unavailable"). The client keeps its address, headers and timeouts."""
    client._transport.close()
    client._transport = httpx.HTTPTransport(limits=CONNECTIONS)


def init_supabase_client() -> Client:
    """Initialize and return a Supabase client from environment variables.

    In demo mode (DEMO_MODE=1) this is the separate demo project.
    """
    if demo_mode():
        supabase_url, supabase_key = demo_database()
    else:
        supabase_url = os.getenv("SUPABASE_URL")
        if not supabase_url:
            raise SupabaseConfigError("Missing required environment variable: SUPABASE_URL")
        supabase_key = _get_env_key()

    try:
        client = create_client(supabase_url, supabase_key)
        for http in (client.auth._http_client, client.postgrest.session, client.storage.session):
            _one_request_per_connection(http)
            http.event_hooks = outbound.hooks(outbound.SUPABASE)
        client.postgrest.session.event_hooks["response"].append(written.after_answer)
        retry_reads(client.postgrest.session)
        retry_reads(client.auth._http_client)  # the sign-in check of every request
        return client
    except Exception as exc:
        logger.exception("Failed to initialize Supabase client")
        raise SupabaseConfigError("Could not initialize Supabase client") from exc


supabase: Client = init_supabase_client()