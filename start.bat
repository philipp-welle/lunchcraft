@echo off
cd /d "%~dp0"
echo Starting LunchCraft Cooking Recommender...
python server.py --port 8765 --open
pause
