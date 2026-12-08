#!/bin/bash
pkill -9 -f "python main.py"; while pgrep -f "python main.py" >/dev/null; do sleep 0.3; done; sleep 0.5
rm -rf /home/user/work/rrtest/root && mkdir -p /home/user/work/rrtest/root
cd /home/user/rankroom/app
RR_ROOT=/home/user/work/rrtest/root /home/user/work/rrvenv/bin/python -c "from rr import db; db.init(); db.set_setting('last_public_url','http://127.0.0.1:8771')"
RR_ROOT=/home/user/work/rrtest/root RR_NO_BROWSER=1 RR_NO_TUNNEL=1 nohup /home/user/work/rrvenv/bin/python main.py > /home/user/work/rrtest/server.log 2>&1 &
sleep 3
