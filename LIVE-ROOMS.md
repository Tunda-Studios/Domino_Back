# Four-player Cutthroat

Run PlayDomino.cmd for the usual profile. Run PlayFour.cmd for four local windows with separate saved profiles. Keep one window per profile. The launchers start the local Node backend on loopback port 3022 and require the MongoDB connection in .env.

1. Sign in with separate accounts or select Guest in each window. In one window select Rooms, select the time per turn and choose Host room. The default is one day. Tap the duration to cycle through one hour and five minutes.
2. Choose Copy code. In the other three windows select Rooms and Join copied.
3. When all four seats are filled, the host chooses Start match. The player holding double six opens. Each player controls only the hand at the bottom.
4. After a round any player can choose Next round. First to six wins.

The server keeps seats when a window closes. Reopen with the same profile to resume, or rejoin with the saved room code. Only the last room is remembered on the device. The deadline continues while offline. Expiry closes the table without awarding a winner. The next round clock begins when the hand is dealt.

The Windows launchers are for local play. For separate devices use a shared HTTPS backend with WebSocket support and run the Windows executable directly with `-dominoServer https://your-server.example` on each computer. Use the actual service URL without /api. A shared server must be deployed separately. Do not expose the local development server directly.

Run node test-live.cjs with port 3017 available to exercise four HTTP and WebSocket clients against MongoDB. It removes the games owned by its randomized test user when finished.

## Friends and groups

Sign in and open Friends from Home. Copy your 12-character code or choose Add friend to enter theirs. The recipient accepts the request in Friends. Accepted friends can see and join each other's waiting tables with open seats. This includes tables where the friend is a guest of another host.

Choose Start group and Invite to send an in-game invitation. Use Live rooms to pick a different turn timer before hosting. Invitations appear in Friends and update while Home or Friends is open. They do not reserve seats. The host starts the match from the room once four players join. Removing a friend also removes pending invitations between you.
