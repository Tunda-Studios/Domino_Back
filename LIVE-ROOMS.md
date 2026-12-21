# Cutthroat lobby

Run PlayDomino.cmd for the usual profile. Run PlayFour.cmd for four local windows with separate saved profiles. Keep one window per profile. The launchers start the local Node backend on loopback port 3022 and require the MongoDB connection in .env.

From Home open Lobby. Quick Match fills one four-person block table at a time and deals automatically. Standard turns last five minutes. Blitz has its own four-player queue with 60 seconds per turn. Private hosts can cycle the timer to Blitz. Drawing keeps the current deadline. Expiry closes the table. Choose Leave queue before the deal to cancel.

Solo starts a draw game against one computer. For a private game, select the timer (one day by default), then 2 players, 3 players or 4 player block. Invite friends or Copy code and have them use Join copied. Once all seats are filled, choose Start match.

Two and three seats use the [Puerto Rican draw rule](https://stmaryscdc.org/wp-content/uploads/2024/05/Dominoes-General-Rules-v1.pdf). Each player gets seven tiles. Draw takes tiles until one fits or the stock is empty. The highest dealt double opens, with the highest pip total as fallback. Four seats use all 28 tiles and double six opens. We retain the existing lock rules and first to six scoring. [Caribbean variants](https://www.pagat.com/domino/line/caribbean.html) differ by country.

The server keeps seats when a window closes. Reopen with the same profile to resume, or rejoin with the saved room code. Only the last room is remembered on the device. The deadline continues while offline. Expiry closes the table without awarding a winner. The next round clock begins when the hand is dealt.

The Windows launchers are for local play. For separate devices use a shared HTTPS backend with WebSocket support and run the Windows executable directly with `-dominoServer https://your-server.example` on each computer. Use the actual service URL without /api. A shared server must be deployed separately. Do not expose the local development server directly.

Run node test-live.cjs with port 3017 available to exercise four HTTP and WebSocket clients against MongoDB. It removes the games owned by its randomized test user when finished.

## Friends and groups

Sign in and open Friends from Home. Copy your 12-character code or choose Add friend to enter theirs. The recipient accepts the request in Friends. Accepted friends can see and join each other's waiting tables with open seats. This includes tables where the friend is a guest of another host.

Choose Start group and Invite to send an in-game invitation. Use Live rooms to pick a different turn timer before hosting. Invitations appear in Friends and update while Home or Friends is open. They do not reserve seats. The host starts the match from the room once four players join. Removing a friend also removes pending invitations between you.
