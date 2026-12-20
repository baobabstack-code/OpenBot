# One Bot per file

Each file here declares one Bot, and the loader reads it alongside `../agents.yaml`. These are the
roles that register when the deployment starts. To add another, copy a file in from
[`../catalog`](../catalog). Deleting a file here stops a Bot registering, but a Bot that already
registered stays until it is retired: see docs/small-business-bots.md.
