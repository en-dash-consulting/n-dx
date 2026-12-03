<?php
function early() {
    global $host;
    include "../config/$host.php";
}
$host = $_SERVER['HTTP_HOST'];
function late() {
    global $host;
    include "../config/$host.php";
}
function unrelated() {
    include "../config/$host.php";
}
$load = function () use ($host) {
    include "../config/$host.php";
};
$plain = function () {
    include "../config/$host.php";
};
$arrow = fn() => include "../config/$host.php";
$shadow = fn($host) => include "../config/$host.php";
