# Backend architecture

Read the request at the route, follow the call into the service and rules, then inspect what MongoDB saves and what each client receives. Keep HTTP validation in routes and domain decisions in services. Avoid direct database writes from Unity.

Preserve optimistic concurrency and atomic wallet updates. Notify clients after persistence succeeds. A socket revision signals the client to request a fresh authorized view. Avoid broadcasting private state. Keep the stable asset IDs aligned with the Unity artwork.

Review existing documents when changing schema defaults. Preserve prior payouts and avoid logging credentials, token links or store receipts.
