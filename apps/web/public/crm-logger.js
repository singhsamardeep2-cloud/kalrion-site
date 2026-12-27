// Shared API-backed Lead Logger for Kalrion.in CRM (Phase 3)
// Replaces browser localStorage mock seeding with validated server ingestion.
(function (window) {
  'use strict';

  const LEADS_ENDPOINT = '/api/v1/leads';

  const createIdempotencyKey = () => {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `lead_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  };

  window.logLead = (page, actionType, details, contact) => {
    const payload = {
      page: String(page || 'Website').trim().slice(0, 120),
      actionType: String(actionType || 'Event').trim().slice(0, 80),
      details: String(details || 'No details provided').trim().slice(0, 2000)
    };

    if (contact && typeof contact === 'object') {
      if (contact.name) payload.contactName = String(contact.name).trim().slice(0, 120);
      if (contact.email) payload.contactEmail = String(contact.email).trim();
      if (contact.phone) payload.contactPhone = String(contact.phone).trim();
    }

    try {
      void fetch(LEADS_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': createIdempotencyKey()
        },
        body: JSON.stringify(payload),
        credentials: 'include',
        keepalive: true
      }).catch(() => {
        // Non-blocking: never interrupt user WhatsApp/call navigation if API is offline.
      });
    } catch {
      // Ignore network/serialization failures cleanly in static preview environments.
    }
  };
})(window);
